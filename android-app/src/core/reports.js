// Report builders. Each report is {title, columns:[{key,label,money?,align?}], rows:[], total?:{}, notes:[]}.
// Renderers: CSV, PDF (jsPDF) and share text. Amounts are minor units of the trip currency.
import { formatMoney, minorToDecimal } from './money.js';
import { curOf, getCurrency } from './currency.js';
import { memberStatement } from './engine.js';

export const dmy = iso => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}-${m}-${y}`; };
/** "Fund · Cash", "Anil", or "Anil ₹2,000 + Biju ₹500 + Fund ₹500". */
export function payerText(e, nm, cur) {
  if (e.payers?.length) return e.payers.map(p => `${p.payer_type === 'fund' ? 'Fund' : nm(p.member_id)} ${formatMoney(p.amount_minor, cur, { style: 'symbol', trim: true })}`).join(' + ');
  return e.paid_by_type === 'fund' ? 'Fund · ' + MODE[e.payment_mode] : nm(e.paid_by_member_id);
}
const MODE = { cash: 'Cash', upi: 'UPI', bank: 'Bank', card: 'Card', other: 'Other' };

export function reportCatalog() {
  return [
    ['summary', 'Trip summary'], ['daily', 'Daily expenses'], ['category', 'Category-wise expenses'], ['members', 'Member-wise expenses'],
    ['advances', 'Advance collection'], ['settlements', 'Settlement report'], ['outstanding', 'Outstanding report'], ['fund', 'Fund reconciliation'], ['expenses', 'Expense register']
  ];
}

export function buildReport(kind, snap, calc, opts = {}) {
  const t = snap.trip, cur = curOf(t.base_currency_code);
  const head = { trip: t, cur, generated: new Date() };
  const nm = id => snap.members.find(m => m.id === id)?.name || '?';
  switch (kind) {
    case 'summary': return { ...head, title: 'Trip summary', columns: [{ key: 'item', label: 'Item' }, { key: 'amount', label: 'Amount', money: true }],
      rows: [
        { item: 'Advances collected', amount: calc.totals.advances },
        { item: 'Payments received from members', amount: calc.totals.received },
        { item: 'Expenses paid from the fund', amount: calc.totals.fund_expenses },
        { item: 'Expenses paid by members personally', amount: calc.totals.personal_expenses },
        { item: 'Total expenses', amount: calc.totals.expenses },
        { item: 'Income received (deposits returned, cashback…)', amount: calc.totals.income || 0 },
        { item: 'Net spent (expenses − income)', amount: calc.totals.net_spent ?? calc.totals.expenses },
        { item: 'Refunds paid to members', amount: calc.totals.refunded },
        { item: 'Cash in hand (fund balance)', amount: calc.totals.cash },
        { item: 'Still to collect from members', amount: calc.totals.outstanding },
        { item: 'Still to refund to members', amount: calc.totals.refundable }
      ], notes: [calc.reconciled ? 'Reconciled: member balances equal the fund balance.' : 'NOT reconciled: ' + calc.problems.join('; ')], sections: [buildReport('members', snap, calc)] };
    case 'daily': return { ...head, title: 'Daily expenses', columns: [{ key: 'date', label: 'Date' }, { key: 'count', label: 'Entries', align: 'right' }, { key: 'amount', label: 'Amount', money: true }],
      rows: calc.byDate.map(([d, a]) => ({ date: dmy(d), count: snap.expenses.filter(e => e.date === d).length, amount: a })), total: { date: 'Total', count: snap.expenses.length, amount: calc.totals.expenses } };
    case 'category': return { ...head, title: 'Category-wise expenses', columns: [{ key: 'cat', label: 'Category' }, { key: 'pct', label: '%', align: 'right' }, { key: 'amount', label: 'Amount', money: true }],
      rows: calc.byCategory.map(([c, a]) => ({ cat: c, pct: calc.totals.expenses ? (a * 100 / calc.totals.expenses).toFixed(1) : '0', amount: a })), total: { cat: 'Total', pct: '100', amount: calc.totals.expenses } };
    case 'members': return { ...head, title: 'Member balances', columns: [{ key: 'name', label: 'Member' }, { key: 'advances', label: 'Advance', money: true }, { key: 'personal', label: 'Paid personally (net)', money: true },
      { key: 'paid_in', label: 'Paid to organiser', money: true }, { key: 'share', label: 'Share', money: true }, { key: 'refunds', label: 'Refunded', money: true }, { key: 'balance', label: 'Balance', money: true }, { key: 'status', label: 'Status' }],
      rows: calc.members.map(m => ({ ...m, name: m.name + (m.is_organiser ? ' (organiser)' : ''), status: m.is_organiser ? 'organiser' : m.status === 'owes' ? 'to pay' : m.status === 'gets_back' ? 'to refund' : 'settled' })),
      total: { name: 'Total', advances: calc.totals.advances, personal: calc.totals.personal_expenses, paid_in: calc.totals.received, share: calc.totals.shares, refunds: calc.totals.refunded, balance: calc.totals.member_balance_sum, status: '' },
      notes: ['Balance: positive = organiser owes the member; negative = member owes the organiser.'] };
    case 'advances': return { ...head, title: 'Advance collection', columns: [{ key: 'date', label: 'Date' }, { key: 'member', label: 'Member' }, { key: 'mode', label: 'Mode' }, { key: 'ref', label: 'Reference' }, { key: 'amount', label: 'Amount', money: true }],
      rows: snap.advances.map(a => ({ date: dmy(a.date), member: a.member_name, mode: MODE[a.account_kind], ref: [a.reference, a.note].filter(Boolean).join(' · '), amount: a.amount_minor })), total: { date: 'Total', amount: calc.totals.advances } };
    case 'settlements': return { ...head, title: 'Settlement report', columns: [{ key: 'date', label: 'Date' }, { key: 'member', label: 'Member' }, { key: 'dir', label: 'Type' }, { key: 'mode', label: 'Mode' }, { key: 'ref', label: 'Reference' }, { key: 'amount', label: 'Amount', money: true }],
      rows: snap.settlements.map(s => ({ date: dmy(s.date), member: s.member_name, dir: (s.reverses_id ? 'REVERSAL of ' : '') + (s.direction === 'member_to_organiser' ? 'Received from member' : 'Refund to member'), mode: MODE[s.account_kind], ref: [s.reference, s.note].filter(Boolean).join(' · '), amount: s.reverses_id ? -s.amount_minor : s.amount_minor })),
      notes: ['Reversals cancel an earlier entry; nothing is deleted.'] };
    case 'outstanding': {
      const L = calc.members.filter(m => !m.is_organiser && m.balance !== 0);
      return { ...head, title: 'Outstanding report', columns: [{ key: 'name', label: 'Member' }, { key: 'phone', label: 'Phone' }, { key: 'what', label: '' }, { key: 'amount', label: 'Amount', money: true }],
        rows: L.sort((a, b) => a.balance - b.balance).map(m => ({ name: m.name, phone: snap.members.find(x => x.id === m.id)?.phone || '', what: m.balance < 0 ? 'to pay organiser' : 'to receive refund', amount: Math.abs(m.balance) })),
        notes: [`To collect: ${formatMoney(calc.totals.outstanding, cur)} · To refund: ${formatMoney(calc.totals.refundable, cur)}`] };
    }
    case 'fund': return { ...head, title: 'Fund reconciliation', columns: [{ key: 'acct', label: 'Account' }, { key: 'in', label: 'In', money: true }, { key: 'out', label: 'Out', money: true }, { key: 'balance', label: 'Balance', money: true }],
      rows: calc.accounts.map(a => ({ acct: a.name, in: a.in, out: a.out, balance: a.balance })),
      total: { acct: 'Total', in: calc.accounts.reduce((x, a) => x + a.in, 0), out: calc.accounts.reduce((x, a) => x + a.out, 0), balance: calc.totals.cash },
      notes: [`Advances ${formatMoney(calc.totals.advances, cur)} + received ${formatMoney(calc.totals.received, cur)} − fund expenses ${formatMoney(calc.totals.fund_expenses, cur)} − refunds ${formatMoney(calc.totals.refunded, cur)} = ${formatMoney(calc.totals.cash, cur)}`,
        `Sum of member balances: ${formatMoney(calc.totals.member_balance_sum, cur)}`, calc.reconciled ? 'Result: RECONCILED' : 'Result: NOT RECONCILED — ' + calc.problems.join('; ')] };
    case 'expenses': return { ...head, title: 'Expense register', columns: [{ key: 'date', label: 'Date' }, { key: 'desc', label: 'Description' }, { key: 'cat', label: 'Category' }, { key: 'payer', label: 'Paid by' },
      { key: 'orig', label: 'Original' }, { key: 'rate', label: 'Rate' }, { key: 'amount', label: `Amount (${t.base_currency_code})`, money: true }, { key: 'split', label: 'Split' }],
      rows: snap.expenses.map(e => ({ date: dmy(e.date), desc: (e.kind === 'income' ? 'INCOME: ' : '') + (e.description || ''), cat: e.category_name, payer: payerText(e, nm, cur),
        orig: e.original_currency_code !== t.base_currency_code ? formatMoney(e.original_amount_minor, curOf(e.original_currency_code), { style: 'code' }) : '',
        rate: e.original_currency_code !== t.base_currency_code ? `${e.exchange_rate} (${dmy(e.exchange_rate_date)}, ${e.exchange_rate_source})` : '',
        amount: e.kind === 'income' ? -e.converted_amount_minor : e.converted_amount_minor, split: `${e.split_mode} · ${e.shares.length}/${snap.members.length}` })), total: { date: 'Net total', amount: calc.totals.net_spent ?? calc.totals.expenses },
      notes: ['Income entries are shown as negative amounts.'] };
    case 'statement': {
      const st = memberStatement(snap, opts.memberId), m = snap.members.find(x => x.id === opts.memberId);
      return { ...head, title: `Statement — ${m?.name || ''}`, columns: [{ key: 'date', label: 'Date' }, { key: 'text', label: 'Entry' }, { key: 'credit', label: 'Credit', money: true }, { key: 'debit', label: 'Debit', money: true }, { key: 'balance', label: 'Balance', money: true }],
        rows: st.lines.map(l => ({ date: dmy(l.date), text: l.text + (l.ref ? ` [${l.ref}]` : ''), credit: l.credit || '', debit: l.debit || '', balance: l.balance })),
        total: { date: '', text: 'Total', credit: st.credit, debit: st.debit, balance: st.balance },
        notes: [st.balance < 0 ? `${m?.name} pays ${formatMoney(-st.balance, cur)} to the organiser.` : st.balance > 0 ? `${m?.name} receives ${formatMoney(st.balance, cur)} back.` : `${m?.name} is fully settled.`] };
    }
    default: throw new Error('Unknown report ' + kind);
  }
}

// ---------- CSV ----------
const q = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function toCSV(reports) {
  const out = [];
  for (const r of [].concat(reports)) {
    const digits = r.cur.digits;
    out.push([r.title, r.trip.name, r.trip.base_currency_code].map(q).join(','));
    out.push(r.columns.map(c => q(c.label + (c.money ? ` (${r.cur.code})` : ''))).join(','));
    const line = row => r.columns.map(c => q(c.money && row[c.key] !== '' && row[c.key] !== undefined ? minorToDecimal(row[c.key], digits) : row[c.key])).join(',');
    for (const row of r.rows) out.push(line(row));
    if (r.total) out.push(line(r.total));
    for (const n of r.notes || []) out.push(q(n));
    out.push('');
    for (const s of r.sections || []) out.push(toCSV(s));
  }
  return '﻿' + out.join('\r\n');
}

// ---------- share texts ----------
export function shareTexts(snap, calc) {
  const t = snap.trip, cur = curOf(t.base_currency_code), f = v => formatMoney(v, cur), dates = t.start_date ? ` (${dmy(t.start_date)}${t.end_date ? ' to ' + dmy(t.end_date) : ''})` : '';
  const org = snap.members.find(m => m.is_organiser);
  return {
    summary: () => [`*${t.name}*${dates}`, `Advances: ${f(calc.totals.advances)}`, `Total expenses: ${f(calc.totals.expenses)}`, `Cash in hand: ${f(calc.totals.cash)}`, '',
      ...calc.members.filter(m => !m.is_organiser).map(m => `${m.name}: share ${f(m.share)} → ${m.balance < 0 ? 'to pay ' + f(-m.balance) : m.balance > 0 ? 'to get back ' + f(m.balance) : 'settled'}`)].join('\n'),
    statement: memberId => { const st = memberStatement(snap, memberId), m = snap.members.find(x => x.id === memberId);
      return [`*${t.name}* — statement for ${m.name}`, '', ...st.lines.map(l => `${dmy(l.date)} ${l.text}: ${l.credit ? 'credit ' + f(l.credit) : ''}${l.credit && l.debit ? ', ' : ''}${l.debit ? 'share ' + f(l.debit) : ''}`), '',
        `Total credit: ${f(st.credit)}`, `Total share: ${f(st.debit)}`, st.balance < 0 ? `Balance: please pay ${f(-st.balance)}` : st.balance > 0 ? `Balance: you get back ${f(st.balance)}` : 'Balance: fully settled'].join('\n'); },
    reminder: memberId => { const m = calc.members.find(x => x.id === memberId);
      return `Hi ${m.name}, a reminder for *${t.name}*: your share is ${f(m.share)} and you have paid ${f(m.advances + m.personal + m.paid_in - m.refunds)}. Balance to pay: *${f(-m.balance)}*. Please pay ${org?.name || 'the organiser'} when convenient. Thank you!`; },
    final: () => [`*${t.name}* — final settlement${dates}`, `Total expenses: ${f(calc.totals.expenses)} · Members: ${snap.members.length}`, '',
      ...calc.members.filter(m => !m.is_organiser).map(m => `${m.name}: share ${f(m.share)}, paid ${f(m.advances + m.personal + m.paid_in - m.refunds)} → ${m.balance === 0 ? 'settled ✓' : m.balance < 0 ? 'still to pay ' + f(-m.balance) : 'still to receive ' + f(m.balance)}`),
      '', calc.totals.outstanding || calc.totals.refundable ? `Open: ${f(calc.totals.outstanding)} to collect, ${f(calc.totals.refundable)} to refund.` : 'All members are settled.'].join('\n')
  };
}

// ---------- PDF ----------
const SAFE = /^[\x20-\x7E€£¥₹฿₩₪₫₱₽₺₴₦₡₵₸₼₾₭₮₲]*$/;
export function pdfMoneyCur(cur) { return SAFE.test(cur.symbol) ? cur : { ...cur, symbol: cur.code }; }

export async function toPDF(reports, fonts) {
  const { jsPDF } = await import('jspdf');
  const { autoTable } = await import('jspdf-autotable');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  if (fonts) {
    doc.addFileToVFS('DejaVuSans.ttf', fonts.regular); doc.addFont('DejaVuSans.ttf', 'DejaVu', 'normal');
    doc.addFileToVFS('DejaVuSans-Bold.ttf', fonts.bold); doc.addFont('DejaVuSans-Bold.ttf', 'DejaVu', 'bold');
    doc.setFont('DejaVu', 'normal');
  }
  const font = fonts ? 'DejaVu' : 'helvetica';
  let first = true;
  const draw = r => {
    if (!first) doc.addPage(); first = false;
    const cur = pdfMoneyCur(r.cur), money = v => (v === '' || v === undefined || v === null ? '' : formatMoney(v, cur, { style: 'symbol' }));
    doc.setFont(font, 'bold'); doc.setFontSize(16); doc.text(r.title, 40, 48);
    doc.setFont(font, 'normal'); doc.setFontSize(10);
    doc.text(`${r.trip.name} · Currency ${r.cur.code}${r.trip.start_date ? ' · ' + dmy(r.trip.start_date) + (r.trip.end_date ? ' to ' + dmy(r.trip.end_date) : '') : ''}`, 40, 66);
    doc.text(`Generated ${dmy(r.generated.toISOString().slice(0, 10))} by Trip Splitter`, 40, 80);
    const body = r.rows.map(row => r.columns.map(c => (c.money ? money(row[c.key]) : String(row[c.key] ?? ''))));
    const foot = r.total ? [r.columns.map(c => (c.money ? money(r.total[c.key]) : String(r.total[c.key] ?? '')))] : undefined;
    autoTable(doc, { startY: 92, head: [r.columns.map(c => c.label)], body, foot, theme: 'grid',
      styles: { font, fontSize: 8.5, cellPadding: 4, overflow: 'linebreak' }, headStyles: { fillColor: [17, 17, 17], font, fontStyle: 'bold' }, footStyles: { fillColor: [235, 235, 235], textColor: 20, font, fontStyle: 'bold' },
      columnStyles: Object.fromEntries(r.columns.map((c, i) => [i, c.money || c.align === 'right' ? { halign: 'right' } : {}])) });
    let y = doc.lastAutoTable.finalY + 16;
    doc.setFontSize(9);
    for (const n of r.notes || []) { const lines = doc.splitTextToSize(n, 515); if (y > 790) { doc.addPage(); y = 48; } doc.text(lines, 40, y); y += 12 * lines.length + 2; }
    for (const s of r.sections || []) draw(s);
  };
  for (const r of [].concat(reports)) draw(r);
  return new Uint8Array(doc.output('arraybuffer'));
}

export const currencyNote = code => { const c = getCurrency(code); return c ? `${c.name} (${c.code}), ${c.digits} decimals` : code; };
