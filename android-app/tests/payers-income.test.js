import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newStore, today } from './helpers.js';

async function setup() {
  const s = await newStore();
  const tid = await s.createTrip({ name: 'Goa', currency: 'INR', organiser_name: 'Org' });
  await s.addMembersBulk(tid, [{ name: 'Anil' }, { name: 'Biju' }]);
  const ms = await s.listMembers(tid), [org, a, b] = [ms.find(m => m.is_organiser), ms.find(m => m.name === 'Anil'), ms.find(m => m.name === 'Biju')];
  return { s, tid, org, a, b, all: [org.id, a.id, b.id] };
}
const bal = (calc, id) => calc.members.find(m => m.id === id).balance;

test('several payers on one bill, including the common fund', async () => {
  const { s, tid, org, a, b, all } = await setup();
  await s.saveAdvance(tid, { member_ids: all, amount_minor: 100000, date: today, mode: 'cash' });
  // ₹3,000 hotel: Anil 2,000 + Biju 500 + fund 500, shared equally (1,000 each)
  const id = await s.saveExpense(tid, { date: today, description: 'Hotel', paid_by_type: 'multi', payment_mode: 'upi', split_mode: 'equal', included: all, original_amount_minor: 300000,
    payers: [{ type: 'member', member_id: a.id, amount_minor: 200000 }, { type: 'member', member_id: b.id, amount_minor: 50000 }, { type: 'fund', amount_minor: 50000 }] });
  const { snap, calc } = await s.compute(tid);
  assert.ok(calc.reconciled, calc.problems.join('; '));
  assert.equal(bal(calc, a.id), 100000 + 200000 - 100000);
  assert.equal(bal(calc, b.id), 100000 + 50000 - 100000);
  assert.equal(bal(calc, org.id), 100000 - 100000);
  assert.equal(calc.totals.fund_expenses, 50000); assert.equal(calc.totals.personal_expenses, 250000);
  assert.equal(calc.accounts.find(x => x.kind === 'upi').balance, -50000);
  assert.equal(snap.expenses.find(e => e.id === id).payers.length, 3);
  const st = await s.statement(tid, a.id);
  assert.ok(st.lines.some(l => /you paid part/.test(l.text) && l.credit === 200000 && l.debit === 100000));
  await assert.rejects(s.saveExpense(tid, { date: today, paid_by_type: 'multi', split_mode: 'equal', included: all, original_amount_minor: 300000, payers: [{ type: 'member', member_id: a.id, amount_minor: 100000 }, { type: 'member', member_id: b.id, amount_minor: 100000 }] }), /add up/);
  await assert.rejects(s.saveExpense(tid, { date: today, paid_by_type: 'multi', split_mode: 'equal', included: all, original_amount_minor: 1000, original_currency_code: 'USD', exchange_rate: '84', rate_approved: true, payers: [{ type: 'member', member_id: a.id, amount_minor: 500 }, { type: 'member', member_id: b.id, amount_minor: 500 }] }), /INR only/);
  // edit back to single payer removes payer lines
  await s.saveExpense(tid, { id, date: today, description: 'Hotel', paid_by_type: 'fund', payment_mode: 'cash', split_mode: 'equal', included: all, original_amount_minor: 300000 });
  assert.equal((await s.compute(tid)).snap.expenses[0].payers.length, 0);
  assert.ok((await s.compute(tid)).calc.reconciled);
});

test('income received by the fund or by a member is credited back to the sharers', async () => {
  const { s, tid, org, a, b, all } = await setup();
  await s.saveAdvance(tid, { member_ids: all, amount_minor: 100000, date: today, mode: 'cash' });
  await s.saveExpense(tid, { date: today, description: 'Room deposit', paid_by_type: 'fund', payment_mode: 'cash', split_mode: 'equal', included: all, original_amount_minor: 300000 });
  // deposit ₹1,500 returned to the fund, shared by all
  await s.saveExpense(tid, { kind: 'income', date: today, description: 'Deposit returned', paid_by_type: 'fund', payment_mode: 'cash', split_mode: 'equal', included: all, original_amount_minor: 150000 });
  // ₹300 cashback received by Anil personally, for Anil and Biju
  await s.saveExpense(tid, { kind: 'income', date: today, description: 'Cashback', paid_by_type: 'member', paid_by_member_id: a.id, split_mode: 'equal', included: [a.id, b.id], original_amount_minor: 30000 });
  const { calc } = await s.compute(tid);
  assert.ok(calc.reconciled, calc.problems.join('; '));
  assert.equal(calc.totals.expenses, 300000); assert.equal(calc.totals.income, 180000); assert.equal(calc.totals.net_spent, 120000);
  assert.equal(calc.totals.cash, 300000 - 300000 + 150000);
  assert.equal(bal(calc, b.id), 100000 - 100000 + 50000 + 15000);
  assert.equal(bal(calc, a.id), 100000 - 100000 + 50000 + 15000 - 30000, 'Anil holds the cashback, so it is counted against him');
  assert.equal(calc.byCategory.reduce((x, c) => x + c[1], 0), 300000, 'income is not counted as spending');
  await assert.rejects(s.saveExpense(tid, { kind: 'income', date: today, paid_by_type: 'multi', split_mode: 'equal', included: all, original_amount_minor: 100, payers: [] }), /one person/);
  const st = await s.statement(tid, b.id);
  assert.equal(st.balance, bal(calc, b.id));
});

test('default member weights are stored and validated', async () => {
  const { s, tid, a } = await setup();
  await s.updateMember(a.id, { default_units: '3' });
  assert.equal((await s.listMembers(tid)).find(m => m.id === a.id).default_units, '3');
  const id = await s.addMember(tid, { name: 'Child', default_units: '0.5' });
  assert.equal((await s.listMembers(tid)).find(m => m.id === id).default_units, '0.5');
  await assert.rejects(s.addMember(tid, { name: 'Bad', default_units: 'x' }), /Default share/);
  await assert.rejects(s.updateMember(a.id, { default_units: '0' }), /Default share/);
});
