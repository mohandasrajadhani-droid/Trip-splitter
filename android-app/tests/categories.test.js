import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newStore, today } from './helpers.js';

test('categories: add, rename, delete with expenses moved', async () => {
  const s = await newStore();
  const tid = await s.createTrip({ name: 'T', currency: 'INR' });
  const ids = (await s.listMembers(tid)).map(m => m.id);
  const sn = await s.addCategory('Snacks');
  assert.equal(await s.addCategory('snacks'), sn, 'same name is not added twice');
  const e = await s.saveExpense(tid, { date: today, category_id: sn, paid_by_type: 'fund', split_mode: 'equal', included: ids, original_amount_minor: 5000 });
  await s.renameCategory(sn, 'Tea & snacks');
  assert.equal((await s.compute(tid)).snap.expenses[0].category_name, 'Tea & snacks');
  await assert.rejects(s.renameCategory(sn, 'food'), /already exists/);
  await s.createRecurring(tid, { template: { category_id: sn, paid_by_type: 'fund', split_mode: 'equal', included: ids, original_amount_minor: 5000 }, frequency: 'daily', start_date: today });
  const used = (await s.listCategoriesWithUse()).find(c => c.id === sn).used;
  assert.equal(used, 1);
  assert.equal(await s.deleteCategory(sn, 'cat-food'), 1);
  assert.equal((await s.compute(tid)).snap.expenses.find(x => x.id === e).category_id, 'cat-food');
  assert.equal((await s.listRecurring(tid))[0].template.category_id, 'cat-food', 'repeating expense moved too');
  await assert.rejects(s.deleteCategory('cat-other'), /kept/);
  assert.ok((await s.compute(tid)).calc.reconciled);
});

test('trip cover photo: set, replace, returned on delete', async () => {
  const st = await newStore();
  const tid = await st.createTrip({ name: 'Goa', currency: 'INR' });
  assert.equal(await st.setTripCover(tid, 'c1.jpg'), '');
  assert.equal(await st.setTripCover(tid, 'c2.jpg'), 'c1.jpg');
  assert.equal((await st.getTrip(tid)).cover_file, 'c2.jpg');
  const files = await st.deleteTrip(tid);
  assert.ok(files.photos.includes('c2.jpg'));
});
