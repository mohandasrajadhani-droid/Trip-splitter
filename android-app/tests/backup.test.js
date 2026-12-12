import { test } from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { newStore, today } from './helpers.js';
import { sqljsDriver } from '../src/db/drivers.js';
import { Store } from '../src/db/store.js';

// The native backup copies the SQLite file; here the same is done with sql.js bytes.
test('21/23/24: database file round trip keeps every record, total and currency', async () => {
  const s = await newStore();
  const tid = await s.createTrip({ name: 'Bangkok', currency: 'THB', organiser_name: 'Org' });
  await s.addMembersBulk(tid, [{ name: 'A' }, { name: 'B' }]);
  const ms = await s.listMembers(tid), ids = ms.map(m => m.id);
  await s.saveAdvance(tid, { member_ids: ids, amount_minor: 300000, date: today, mode: 'cash' });
  const e = await s.saveExpense(tid, { date: today, paid_by_type: 'fund', payment_mode: 'cash', split_mode: 'equal', included: ids, original_amount_minor: 10000, original_currency_code: 'USD', exchange_rate: '35.12', exchange_rate_date: today, rate_approved: true });
  await s.addReceipt(e, { file_name: 'r-1.jpg', size_bytes: 1234 });
  await s.addSettlement(tid, { member_id: ids[1], direction: 'member_to_organiser', amount_minor: 100, date: today, mode: 'upi', reference: 'R1' });
  const before = await s.exportAll(), statsBefore = await s.stats(), calcBefore = (await s.compute(tid)).calc;

  const bytes = s._driver.exportBytes();
  const r = await new Store(await sqljsDriver({ initSqlJs, bytes })).init(); // reopening also re-runs migrations safely
  const after = await r.exportAll();
  for (const t of Object.keys(before.tables)) assert.deepEqual(after.tables[t], before.tables[t], t);
  assert.deepEqual(await r.stats(), statsBefore);
  const calcAfter = (await r.compute(tid)).calc;
  assert.deepEqual(calcAfter.totals, calcBefore.totals);
  assert.equal(calcAfter.totals.expenses, 351200, 'USD 100 at 35.12 = THB 3,512.00');
  assert.equal((await r.getTrip(tid)).base_currency_code, 'THB');
  assert.equal((await r.latestRate(tid, 'USD')).rate, '35.12', 'rate history restored');
  assert.equal((await r.allReceiptFiles())[0], 'r-1.jpg');
});

test('27: a failed write is rolled back completely', async () => {
  const s = await newStore();
  const tid = await s.createTrip({ name: 'T', currency: 'INR' });
  const [o] = await s.listMembers(tid);
  const before = await s.stats();
  // second member id does not exist -> foreign key failure after the expense row was inserted
  await assert.rejects(s.saveExpense(tid, { date: today, paid_by_type: 'fund', split_mode: 'exact', included: [o.id], exact: { [o.id]: 500 }, original_amount_minor: 500, legacy_shares: [{ member_id: o.id, share_minor: 250 }, { member_id: 'missing', share_minor: 250 }] }));
  assert.deepEqual(await s.stats(), before, 'nothing half-saved');
  assert.equal((await s.compute(tid)).calc.reconciled, true);
});

test('27: opening a damaged database file reports an error instead of losing data', async () => {
  const junk = new Uint8Array(4096).fill(7);
  await assert.rejects((async () => { const d = await sqljsDriver({ initSqlJs, bytes: junk }); await new Store(d).init(); })());
});

test('performance: 100 members, 300 expenses computes quickly', async () => {
  const s = await newStore();
  const tid = await s.createTrip({ name: 'Big', currency: 'INR' });
  await s.addMembersBulk(tid, Array.from({ length: 99 }, (_, i) => ({ name: 'P' + i })));
  const ids = (await s.listMembers(tid)).map(m => m.id);
  await s.saveAdvance(tid, { member_ids: ids, amount_minor: 1000000, date: today });
  for (let i = 0; i < 300; i++) await s.saveExpense(tid, { date: today, paid_by_type: 'fund', split_mode: i % 2 ? 'equal' : 'units', included: ids.slice(0, 50 + (i % 50)), units: {}, original_amount_minor: 100001 + i });
  const t = Date.now(); const { calc } = await s.compute(tid); const ms = Date.now() - t;
  assert.ok(calc.reconciled, calc.problems.join(';'));
  assert.ok(ms < 3000, `compute took ${ms} ms`);
});
