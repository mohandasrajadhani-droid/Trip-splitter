// Financial engine. Pure functions over a trip snapshot (no database access).
// All amounts are integer minor units of the trip's base currency.
//
// Member balance (positive = the organiser's fund owes the member, negative = member owes the fund):
//   balance = advances + paid personally for the group + payments to organiser
//             − share of expenses − refunds received from organiser
// Cash held by the organiser's fund:
//   cash = advances + payments received − expenses paid from fund − refunds paid
// Identity checked on every computation:  Σ member balances = cash = Σ account balances.

export const signOf = s => (s.reverses_id ? -1 : 1);

export function computeTrip(snap) {
  const { members, accounts, advances, expenses, settlements } = snap;
  const M = new Map(members.map(m => [m.id, {
    id: m.id, name: m.name, is_organiser: !!m.is_organiser,
    advances: 0, personal: 0, paid_in: 0, share: 0, refunds: 0, balance: 0
  }]));
  const A = new Map(accounts.map(a => [a.id, { id: a.id, kind: a.kind, name: a.name, in: 0, out: 0, balance: 0 }]));
  const problems = [];
  const acct = (id, dir, amt) => { const a = A.get(id); if (!a) { problems.push(`Unknown payment account ${id}`); return; } a[dir] += amt; };

  let totalAdvances = 0, totalExpenses = 0, fundExpenses = 0, personalExpenses = 0, received = 0, refunded = 0;
  const byCategory = new Map(), byDate = new Map(), foreign = [];

  for (const a of advances) {
    totalAdvances += a.amount_minor;
    const m = M.get(a.member_id); if (m) m.advances += a.amount_minor; else problems.push(`Advance ${a.id} has an unknown member`);
    acct(a.account_id, 'in', a.amount_minor);
  }

  let totalIncome = 0, fundIncome = 0, memberIncome = 0;
  for (const e of expenses) {
    const amt = e.converted_amount_minor, inc = e.kind === 'income', sg = inc ? -1 : 1;
    // who paid (expense) or who received (income): several payers, the fund, or one member
    const parts = e.payers?.length ? e.payers.map(p => ({ fund: p.payer_type === 'fund', id: p.member_id, amt: p.amount_minor }))
      : [{ fund: e.paid_by_type === 'fund', id: e.paid_by_member_id, amt }];
    if (parts.reduce((a, p) => a + p.amt, 0) !== amt) problems.push(`Payers of "${e.description || e.id}" do not add up to the amount`);
    if (inc) totalIncome += amt;
    else {
      totalExpenses += amt;
      byCategory.set(e.category_name || e.category_id, (byCategory.get(e.category_name || e.category_id) || 0) + amt);
      byDate.set(e.date, (byDate.get(e.date) || 0) + amt);
    }
    if (e.original_currency_code !== snap.trip.base_currency_code) foreign.push(e);
    for (const p of parts) {
      if (p.fund) { if (inc) { fundIncome += p.amt; acct(e.account_id, 'in', p.amt); } else { fundExpenses += p.amt; acct(e.account_id, 'out', p.amt); } }
      else {
        const m = M.get(p.id); if (!m) { problems.push(`Entry ${e.id} has an unknown payer`); continue; }
        if (inc) { memberIncome += p.amt; m.personal -= p.amt; m.held = (m.held || 0) + p.amt; } else { personalExpenses += p.amt; m.personal += p.amt; }
      }
    }
    let s = 0;
    for (const sh of e.shares || []) {
      s += sh.share_minor;
      const m = M.get(sh.member_id); if (m) m.share += sg * sh.share_minor; else problems.push(`Entry ${e.id} has a share for an unknown member`);
    }
    if (s !== amt) problems.push(`Shares of "${e.description || e.id}" add up to ${s}, not ${amt}`);
  }

  for (const st of settlements) {
    const sg = signOf(st), amt = st.amount_minor * sg, m = M.get(st.member_id);
    if (!m) { problems.push(`Settlement ${st.id} has an unknown member`); continue; }
    if (st.direction === 'member_to_organiser') { m.paid_in += amt; received += amt; acct(st.account_id, sg > 0 ? 'in' : 'out', st.amount_minor); }
    else { m.refunds += amt; refunded += amt; acct(st.account_id, sg > 0 ? 'out' : 'in', st.amount_minor); }
  }

  let sumBal = 0, outstanding = 0, refundable = 0;
  for (const m of M.values()) {
    m.balance = m.advances + m.personal + m.paid_in - m.share - m.refunds;
    sumBal += m.balance;
    if (!m.is_organiser) { if (m.balance < 0) outstanding -= m.balance; else refundable += m.balance; }
    m.status = m.balance < 0 ? 'owes' : m.balance > 0 ? 'gets_back' : 'settled';
  }
  let sumAcct = 0;
  for (const a of A.values()) { a.balance = a.in - a.out; sumAcct += a.balance; }

  const cash = totalAdvances + received + fundIncome - fundExpenses - refunded;
  const totalShares = [...M.values()].reduce((x, m) => x + m.share, 0);
  if (sumBal !== cash) problems.push(`Member balances (${sumBal}) do not equal cash in hand (${cash})`);
  if (sumAcct !== cash) problems.push(`Account balances (${sumAcct}) do not equal cash in hand (${cash})`);
  if (totalShares !== totalExpenses - totalIncome) problems.push(`Total shares (${totalShares}) do not equal expenses minus income (${totalExpenses - totalIncome})`);

  return {
    members: [...M.values()], accounts: [...A.values()],
    totals: { advances: totalAdvances, expenses: totalExpenses, income: totalIncome, net_spent: totalExpenses - totalIncome, fund_income: fundIncome, member_income: memberIncome, fund_expenses: fundExpenses, personal_expenses: personalExpenses,
      received, refunded, cash, outstanding, refundable, shares: totalShares, member_balance_sum: sumBal },
    byCategory: [...byCategory.entries()].sort((a, b) => b[1] - a[1]),
    byDate: [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    foreign, reconciled: problems.length === 0, problems
  };
}

/** Lines of one member's statement, oldest first, with running balance. */
export function memberStatement(snap, memberId) {
  const L = [];
  for (const a of snap.advances) if (a.member_id === memberId) L.push({ date: a.date, kind: 'advance', text: `Advance (${a.account_kind || ''})`.replace(' ()', ''), ref: a.reference, credit: a.amount_minor, debit: 0, total: a.amount_minor });
  for (const e of snap.expenses) {
    const inc = e.kind === 'income', sh = (e.shares || []).find(s => s.member_id === memberId)?.share_minor || 0;
    const part = e.payers?.length ? (e.payers.find(p => p.member_id === memberId)?.amount_minor || 0) : (e.paid_by_type === 'member' && e.paid_by_member_id === memberId ? e.converted_amount_minor : 0);
    if (!sh && !part) continue;
    const label = (e.description || e.category_name || (inc ? 'Income' : 'Expense'));
    if (inc) L.push({ date: e.date, kind: 'expense', text: 'Income: ' + label + (part ? ' · received by you' : ''), ref: e.reference, credit: sh, debit: part, total: e.converted_amount_minor, expense: e });
    else L.push({ date: e.date, kind: 'expense', text: label + (part ? (part === e.converted_amount_minor ? ' · paid by you' : ' · you paid part') : ''), ref: e.reference, credit: part, debit: sh, total: e.converted_amount_minor, expense: e });
  }
  for (const s of snap.settlements) if (s.member_id === memberId) {
    const sg = signOf(s), toOrg = s.direction === 'member_to_organiser';
    L.push({ date: s.date, kind: 'settlement', text: (sg < 0 ? 'Reversal: ' : '') + (toOrg ? 'Payment to organiser' : 'Refund from organiser'), ref: s.reference,
      credit: toOrg ? s.amount_minor * sg : 0, debit: toOrg ? 0 : s.amount_minor * sg, total: s.amount_minor });
  }
  const order = { advance: 0, expense: 1, settlement: 2 };
  L.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
  let run = 0; for (const x of L) { run += x.credit - x.debit; x.balance = run; }
  return { lines: L, credit: L.reduce((a, x) => a + x.credit, 0), debit: L.reduce((a, x) => a + x.debit, 0), balance: run };
}
