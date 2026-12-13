import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newStore } from './helpers.js';
import { Store } from '../src/db/store.js';

test('period arithmetic keeps month-end days', () => {
  assert.equal(Store.addPeriod('2026-01-31', 'monthly', 1, 31), '2026-02-28');
  assert.equal(Store.addPeriod('2026-01-31', 'monthly', 2, 31), '2026-03-31');
  assert.equal(Store.addPeriod('2026-12-30', 'daily', 3), '2027-01-02');
  assert.equal(Store.addPeriod('2026-12-10', 'weekly', 1), '2026-12-17');
});

test('recurring expense: due occurrences are added once, end date respected, balances reconcile', async () => {
  const s = await newStore();
  const tid = await s.createTrip({ name: 'Munnar', currency: 'INR', organiser_name: 'Org' });
  await s.addMembersBulk(tid, [{ name: 'A' }, { name: 'B' }]);
  const ids = (await s.listMembers(tid)).map(m => m.id);
  const tpl = { description: 'Driver bata', category_id: 'cat-travel', paid_by_type: 'fund', payment_mode: 'cash', split_mode: 'equal', included: ids, original_amount_minor: 60000 };
  const first = await s.saveExpense(tid, { ...tpl, date: '2026-12-10' });
  const rid = await s.createRecurring(tid, { template: tpl, frequency: 'daily', start_date: '2026-12-10', end_date: '2026-12-14', first_expense_id: first });
  let added = await s.generateDue('2026-12-12');
  assert.deepEqual(added.map(a => a.date), ['2026-12-11', '2026-12-12']);
  assert.equal((await s.generateDue('2026-12-12')).length, 0, 'never duplicated');
  added = await s.generateDue('2026-12-31');
  assert.deepEqual(added.map(a => a.date), ['2026-12-13', '2026-12-14'], 'stops at end date');
  const r = (await s.listRecurring(tid))[0];
  assert.equal(r.active, 0); assert.equal(r.stop_reason, 'Ended'); assert.equal(r.expense_count, 5);
  const { calc } = await s.compute(tid);
  assert.equal(calc.totals.expenses, 300000); assert.ok(calc.reconciled);
  await s.deleteRecurring(rid);
  assert.equal((await s.compute(tid)).snap.expenses.length, 5, 'deleting the rule keeps expenses');
});

test('recurring: stop, monthly, and paused for completed trips', async () => {
  const s = await newStore();
  const tid = await s.createTrip({ name: 'Flat', currency: 'INR' });
  const ids = (await s.listMembers(tid)).map(m => m.id);
  const tpl = { description: 'Rent', paid_by_type: 'fund', payment_mode: 'bank', split_mode: 'equal', included: ids, original_amount_minor: 1000000 };
  const rid = await s.createRecurring(tid, { template: tpl, frequency: 'monthly', start_date: '2026-01-31' });
  assert.deepEqual((await s.generateDue('2026-04-30')).map(a => a.date), ['2026-02-28', '2026-03-31', '2026-04-30']);
  await s.updateTrip(tid, { status: 'completed' });
  assert.equal((await s.generateDue('2026-08-31')).length, 0, 'completed trips do not grow');
  await s.updateTrip(tid, { status: 'active' });
  await s.stopRecurring(rid);
  assert.equal((await s.generateDue('2026-08-31')).length, 0, 'stopped rule does nothing');
});

test('a version-1 database (existing install / old backup) upgrades to version 2 with data kept', async () => {
  const initSqlJs = (await import('sql.js')).default;
  const { sqljsDriver } = await import('../src/db/drivers.js');
  const { MIGRATIONS } = await import('../src/db/schema.js');
  const d = await sqljsDriver({ initSqlJs });
  await d.exec(MIGRATIONS[0].sql);
  await d.run("INSERT INTO schema_migrations VALUES (1,'initial schema','2026-12-12T00:00:00Z')");
  await d.run("INSERT INTO currencies VALUES ('INR','356','Indian Rupee',2,'₹','[]')");
  await d.run("INSERT INTO trips (id,name,base_currency_code,currency_symbol,currency_decimal_places,created_at,updated_at) VALUES ('t','Old','INR','₹',2,'x','x')");
  const s = await new Store(d).init();
  assert.equal(await s.schemaVersion(), 5);
  assert.equal((await s.getTrip('t')).name, 'Old');
  assert.deepEqual(await s.listRecurring('t'), []);
});
