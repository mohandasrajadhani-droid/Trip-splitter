import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newStore } from './helpers.js';
import { extractLegacy, importLegacy, oldBalances } from '../src/core/legacy.js';

// Data in exactly the shape the earlier app saved under localStorage "tripsplit.v1".
const legacy = {
  cur: 't1', savedAt: 1765000000000, backupAt: 0,
  trips: [
    { id: 'sample1', name: 'Munnar trip', sample: true, members: [], adv: [], exp: [], settled: {} },
    {
      id: 't1', name: 'Sabarimala', start: '2026-12-08', end: '2026-12-12', settled: { b: -120.5 },
      members: [{ id: 'o', name: 'Me', phone: '', org: true }, { id: 'a', name: 'Anil', phone: '9847012345' }, { id: 'b', name: 'Biju', phone: '' }, { id: 'c', name: 'Ravi + son', phone: '+91 98950 11111' }],
      adv: [{ id: 'x1', mid: 'o', amt: 2000, date: '2026-12-08', mode: 'Cash', note: '' }, { id: 'x2', mid: 'a', amt: 2000, date: '2026-12-08', mode: 'UPI', note: '' },
        { id: 'x3', mid: 'b', amt: 1500.5, date: '2026-12-08', mode: 'Bank', note: 'part' }, { id: 'x4', mid: 'c', amt: 3000, date: '2026-12-09', mode: 'UPI', note: '' }],
      exp: [
        { id: 'e1', date: '2026-12-08', cat: 'Other', desc: 'Poomala', amt: 350, paidBy: 'fund', mode: 'equal', inc: ['o', 'a', 'b', 'c'], units: {}, exact: {} },
        { id: 'e2', date: '2026-12-09', cat: 'Food', desc: 'Lunch', amt: 1000, paidBy: 'fund', mode: 'equal', inc: ['o', 'a', 'b'], units: {}, exact: {} },
        { id: 'e3', date: '2026-12-09', cat: 'Stay', desc: 'Rooms', amt: 4999.99, paidBy: 'fund', mode: 'units', inc: ['o', 'a', 'b', 'c'], units: { o: 1, a: 1, b: 1, c: 1.5 }, exact: {} },
        { id: 'e4', date: '2026-12-10', cat: 'Fuel', desc: 'Diesel', amt: 1800, paidBy: 'a', mode: 'equal', inc: ['o', 'a', 'b', 'c'], units: {}, exact: {} },
        { id: 'e5', date: '2026-12-10', cat: 'Prasadam', desc: 'Aravana', amt: 1300, paidBy: 'fund', mode: 'exact', inc: ['o', 'a', 'c'], units: {}, exact: { o: 300, a: 300, c: 700 } }
      ]
    }
  ]
};

test('26: legacy data is found in JSON and in "Save to phone" HTML files', () => {
  assert.equal(extractLegacy(JSON.stringify(legacy)).trips.length, 2);
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const OPEN = '<script id="embedded" type="application/' + 'json">';
  const a = html.indexOf(OPEN), b = html.indexOf('</' + 'script>', a);
  const saved = html.slice(0, a + OPEN.length) + JSON.stringify(legacy).replace(/</g, '\\u003c') + html.slice(b);
  assert.equal(extractLegacy(saved).trips[1].name, 'Sabarimala');
  assert.equal(extractLegacy('<html>nothing</html>'), null);
});

test('26: legacy migration keeps every amount and verifies totals', async () => {
  const s = await newStore();
  const rep = await importLegacy(s, legacy, 'test');
  assert.ok(rep.ok, JSON.stringify(rep));
  const r = rep.trips.find(x => x.legacy_id === 't1');
  assert.equal(r.status, 'imported'); assert.equal(rep.trips[0].status, 'skipped (sample trip)');
  const old = oldBalances(legacy.trips[1]);
  const { snap, calc } = await s.compute(r.trip_id);
  assert.equal(snap.trip.base_currency_code, 'INR');
  assert.equal(calc.totals.advances, old.advances); assert.equal(calc.totals.expenses, old.expenses); assert.equal(calc.totals.cash, old.cash);
  assert.equal(calc.totals.advances, 850050);
  assert.ok(calc.reconciled, calc.problems.join('; '));
  assert.equal(snap.legacyFlags.length, 1, 'old settled tick kept as information');
  assert.equal(snap.settlements.length, 0, 'no payments invented');
  assert.ok(snap.members.find(m => m.is_organiser).name === 'Me');
  const again = await importLegacy(s, legacy, 'test');
  assert.equal(again.trips[1].status, 'skipped (already imported)');
  const raw = await s.read(d => d.all('SELECT original_json FROM legacy_imports'));
  assert.equal(raw.length, 2); assert.deepEqual(JSON.parse(raw[0].original_json), legacy, 'original data kept unchanged');
});
