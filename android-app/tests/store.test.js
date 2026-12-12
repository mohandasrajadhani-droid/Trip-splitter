import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newStore, today } from './helpers.js';

async function tripWith(store, n = 4, currency = 'INR') {
  const tid = await store.createTrip({ name: 'Test trip', currency, start_date: today, organiser_name: 'Org' });
  const names = Array.from({ length: n - 1 }, (_, i) => ({ name: 'M' + (i + 1), phone: String(9000000000 + i) }));
  await store.addMembersBulk(tid, names);
  const ms = await store.listMembers(tid);
  return { tid, ms, org: ms.find(m => m.is_organiser), others: ms.filter(m => !m.is_organiser) };
}
const exp = (o) => ({ date: today, description: 'x', paid_by_type: 'fund', payment_mode: 'cash', split_mode: 'equal', ...o });

test('1-2 fresh database and trip creation', async () => {
  const s = await newStore();
  assert.equal(await s.schemaVersion(), 3);
  const tid = await s.createTrip({ name: 'Goa', currency: 'INR', start_date: '2026-12-20', end_date: '2026-12-23', destination: 'Goa', description: 'Year end' });
  const t = await s.getTrip(tid);
  assert.equal(t.base_currency_code, 'INR'); assert.equal(t.currency_symbol, '₹'); assert.equal(t.currency_decimal_places, 2); assert.equal(t.status, 'active');
  assert.equal((await s.listMembers(tid)).length, 1, 'organiser is added');
  await assert.rejects(s.createTrip({ name: 'Bad', start_date: '2026-12-20', end_date: '2026-12-01' }));
  await assert.rejects(s.createTrip({ name: '' }));
});

test('3 and 15: 100 participants with duplicate prevention', async () => {
  const s = await newStore();
  const { tid } = await tripWith(s, 100);
  assert.equal((await s.listMembers(tid)).length, 100);
  const r = await s.addMembersBulk(tid, [{ name: 'm1' }, { name: 'New', phone: '+91 90000 00005' }, { name: 'Fresh', phone: '98470 12345' }]);
  assert.equal(r.added.length, 1); assert.equal(r.skipped.length, 2);
  await assert.rejects(s.addMember(tid, { name: 'M2' }), /already exists/);
  await assert.rejects(s.addMember(tid, { name: 'Other', phone: '09000000003' }), /already belongs/);
});

test('4-10: advances, splits, exclusions, personal payments and reconciliation', async () => {
  const s = await newStore();
  const { tid, org, others: [a, b, c] } = await tripWith(s, 4);
  await s.saveAdvance(tid, { member_ids: [org.id, a.id, b.id, c.id], amount_minor: 500000, date: today, mode: 'upi', reference: 'UTR1' });
  await s.saveAdvance(tid, { member_id: c.id, amount_minor: 100000, date: today, mode: 'cash', note: 'top-up' });
  // equal split 1000.00 among 3 -> 333.34/333.33/333.33
  const e1 = await s.saveExpense(tid, exp({ original_amount_minor: 100000, included: [org.id, a.id, b.id] }));
  // unit split 1000 with c = 1.5
  await s.saveExpense(tid, exp({ original_amount_minor: 100000, split_mode: 'units', included: [org.id, a.id, b.id, c.id], units: { [org.id]: '1', [a.id]: '1', [b.id]: '1', [c.id]: '1.5' }, payment_mode: 'upi' }));
  // exact split
  await s.saveExpense(tid, exp({ original_amount_minor: 30000, split_mode: 'exact', included: [a.id, b.id], exact: { [a.id]: 10000, [b.id]: 20000 } }));
  await assert.rejects(s.saveExpense(tid, exp({ original_amount_minor: 30000, split_mode: 'exact', included: [a.id, b.id], exact: { [a.id]: 10000, [b.id]: 10000 } })), /add up/);
  // personal payment by a
  await s.saveExpense(tid, exp({ original_amount_minor: 120000, paid_by_type: 'member', paid_by_member_id: a.id, included: [org.id, a.id, b.id, c.id] }));
  const { snap, calc } = await s.compute(tid);
  assert.ok(calc.reconciled, calc.problems.join('; '));
  const e1shares = snap.expenses.find(e => e.id === e1).shares.map(x => x.share_minor).sort();
  assert.deepEqual(e1shares, [33333, 33333, 33334]);
  assert.equal(calc.totals.advances, 2100000);
  assert.equal(calc.totals.expenses, 350000);
  assert.equal(calc.totals.cash, 2100000 - 230000);
  const ma = calc.members.find(m => m.id === a.id);
  assert.equal(ma.personal, 120000);
  const cash = calc.accounts.find(x => x.kind === 'cash'), upi = calc.accounts.find(x => x.kind === 'upi');
  assert.equal(cash.balance, 100000 - 100000 - 30000); assert.equal(upi.balance, 2000000 - 100000);
  assert.equal(cash.balance + upi.balance + calc.accounts.find(x => x.kind === 'bank').balance, calc.totals.cash);
});

test('11-13: partial, multiple settlements, refunds and reversal', async () => {
  const s = await newStore();
  const { tid, org, others: [a, b] } = await tripWith(s, 3);
  await s.saveAdvance(tid, { member_ids: [org.id, a.id, b.id], amount_minor: 100000, date: today });
  await s.saveExpense(tid, exp({ original_amount_minor: 450000, included: [org.id, a.id, b.id] })); // 1500 each, cash -1500
  let { calc } = await s.compute(tid);
  assert.equal(calc.members.find(m => m.id === a.id).balance, -50000);
  await s.addSettlement(tid, { member_id: a.id, direction: 'member_to_organiser', amount_minor: 20000, date: today, mode: 'upi', reference: 'UPI-1' });
  await s.addSettlement(tid, { member_id: a.id, direction: 'member_to_organiser', amount_minor: 30000, date: today, mode: 'cash' });
  const wrong = await s.addSettlement(tid, { member_id: b.id, direction: 'member_to_organiser', amount_minor: 99999, date: today });
  ({ calc } = await s.compute(tid));
  assert.equal(calc.members.find(m => m.id === a.id).balance, 0);
  assert.equal(calc.members.find(m => m.id === a.id).status, 'settled');
  await s.reverseSettlement(wrong, { note: 'typed wrong' });
  await assert.rejects(s.reverseSettlement(wrong), /already reversed/);
  ({ calc } = await s.compute(tid));
  assert.equal(calc.members.find(m => m.id === b.id).balance, -50000);
  // overpay then refund
  await s.addSettlement(tid, { member_id: b.id, direction: 'member_to_organiser', amount_minor: 60000, date: today });
  ({ calc } = await s.compute(tid));
  assert.equal(calc.members.find(m => m.id === b.id).balance, 10000);
  await s.addSettlement(tid, { member_id: b.id, direction: 'organiser_to_member', amount_minor: 10000, date: today });
  ({ calc } = await s.compute(tid));
  assert.equal(calc.members.find(m => m.id === b.id).balance, 0);
  assert.equal(calc.totals.outstanding, 0); assert.equal(calc.totals.refundable, 0);
  assert.ok(calc.reconciled, calc.problems.join('; '));
  assert.equal(calc.totals.cash, calc.members.find(m => m.id === org.id).balance, 'when all others settle, cash = organiser position');
  await assert.rejects(s.addSettlement(tid, { member_id: org.id, direction: 'member_to_organiser', amount_minor: 1, date: today }), /organiser/);
  const st = await s.statement(tid, b.id);
  assert.equal(st.balance, 0);
  assert.equal((await s.listSettlements(tid)).length, 6);
});

test('14: expense modification and deletion keep the books balanced', async () => {
  const s = await newStore();
  const { tid, org, others: [a] } = await tripWith(s, 2);
  await s.saveAdvance(tid, { member_ids: [org.id, a.id], amount_minor: 50000, date: today });
  const id = await s.saveExpense(tid, exp({ original_amount_minor: 30000, included: [org.id, a.id] }));
  await s.saveExpense(tid, exp({ id, original_amount_minor: 40001, included: [org.id, a.id], description: 'edited', payment_mode: 'bank' }));
  let { snap, calc } = await s.compute(tid);
  assert.equal(snap.expenses.length, 1); assert.equal(snap.expenses[0].converted_amount_minor, 40001);
  assert.ok(calc.reconciled); assert.equal(calc.accounts.find(x => x.kind === 'bank').balance, -40001);
  assert.equal((await s.findDuplicateExpense(tid, { date: today, original_amount_minor: 40001, original_currency_code: 'INR', description: 'EDITED' })).length, 1);
  await s.deleteExpense(id);
  ({ calc } = await s.compute(tid));
  assert.equal(calc.totals.expenses, 0); assert.equal(calc.totals.cash, 100000);
  assert.ok((await s.auditLog(tid)).some(r => r.action === 'delete' && r.entity === 'expense'));
  await assert.rejects(s.deleteMember(a.id), /advances/);
});

test('multi-currency: trips in INR, USD, EUR, AED, JPY and KWD; foreign expense; currency lock', async () => {
  const s = await newStore();
  for (const [code, amt, exp1] of [['INR', '1500', 150000], ['USD', '150', 15000], ['EUR', '250', 25000], ['AED', '500', 50000], ['JPY', '10000', 10000], ['KWD', '12.345', 12345]]) {
    const { tid, org, others } = await tripWith(s, 3, code);
    const t = await s.getTrip(tid);
    const { toMinor } = await import('../src/core/money.js');
    const m = toMinor(amt, t.currency_decimal_places);
    assert.equal(m, exp1, code);
    await s.saveAdvance(tid, { member_ids: [org.id, ...others.map(o => o.id)], amount_minor: m, date: today });
    await s.saveExpense(tid, exp({ original_amount_minor: m, original_currency_code: code, included: [org.id, ...others.map(o => o.id)] }));
    const { calc } = await s.compute(tid);
    assert.ok(calc.reconciled, code + ': ' + calc.problems.join('; '));
    assert.equal(calc.totals.cash, m * 2, code);
  }
  // AED trip with a USD expense at 3.6725
  const { tid, org, others } = await tripWith(s, 3, 'AED');
  const all = [org.id, ...others.map(o => o.id)];
  await assert.rejects(s.saveExpense(tid, exp({ original_amount_minor: 10000, original_currency_code: 'USD', exchange_rate: '3.6725', included: all })), /Confirm/);
  const id = await s.saveExpense(tid, exp({ original_amount_minor: 10000, original_currency_code: 'USD', exchange_rate: '3.6725', exchange_rate_date: today, rate_approved: true, included: all }));
  const { snap, calc } = await s.compute(tid);
  const e = snap.expenses.find(x => x.id === id);
  assert.equal(e.original_amount_minor, 10000); assert.equal(e.original_currency_code, 'USD');
  assert.equal(e.converted_amount_minor, 36725); assert.equal(e.exchange_rate, '3.6725'); assert.equal(e.exchange_rate_source, 'manual');
  assert.equal(calc.totals.expenses, 36725); assert.ok(calc.reconciled);
  assert.equal((await s.latestRate(tid, 'USD')).rate, '3.6725', 'rate history saved');
  await assert.rejects(s.updateTrip(tid, { currency: 'USD' }), /only be changed/);
  const t2 = await s.createTrip({ name: 'Empty', currency: 'INR' });
  await s.updateTrip(t2, { currency: 'THB' });
  assert.equal((await s.getTrip(t2)).base_currency_code, 'THB');
  const dash = await s.dashboard();
  assert.ok(dash.byCurrency.every(g => typeof g.currency === 'string'));
  assert.equal(new Set(dash.byCurrency.map(g => g.currency)).size, dash.byCurrency.length, 'totals are kept per currency');
});

test('member photos: set, replace, clear; returned for deletion', async () => {
  const s = await newStore();
  const { tid, others: [a] } = await tripWith(s, 2);
  assert.equal(await s.setMemberPhoto(a.id, 'p-1.jpg'), '');
  assert.equal(await s.setMemberPhoto(a.id, 'p-2.jpg'), 'p-1.jpg', 'old file returned so it can be deleted');
  assert.equal((await s.listMembers(tid)).find(m => m.id === a.id).photo_file, 'p-2.jpg');
  assert.deepEqual(await s.allPhotoFiles(), ['p-2.jpg']);
  const files = await s.deleteTrip(tid);
  assert.deepEqual(files.photos, ['p-2.jpg']);
});
