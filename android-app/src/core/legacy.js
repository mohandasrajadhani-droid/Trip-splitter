// Migration of data from the earlier HTML/web version of Trip Splitter (localStorage key "tripsplit.v1").
// Sources: the browser key itself, a JSON backup, or a "Save to phone" HTML file with data embedded.
// Historical amounts and shares are kept exactly; every trip is verified against the old calculation.
import { toMinor } from './money.js';
import { computeTrip } from './engine.js';
import { uid, nowIso } from '../db/store.js';

export const LEGACY_KEY = 'tripsplit.v1';
const OPEN = '<script id="embedded" type="application/' + 'json">';

/** Find legacy data in any supported text. Returns {trips:[...]} or null. */
export function extractLegacy(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { const d = JSON.parse(t); if (d && Array.isArray(d.trips)) return d; } catch { /* not plain JSON */ }
  const a = t.indexOf(OPEN);
  if (a >= 0) {
    const b = t.indexOf('</' + 'script>', a + OPEN.length);
    try { const d = JSON.parse(t.slice(a + OPEN.length, b)); if (d && Array.isArray(d.trips)) return d; } catch { /* broken */ }
  }
  return null;
}

// --- The old app's share calculation, reproduced exactly (float rupees, remainder to first member) ---
const r2 = n => Math.round((+n || 0) * 100) / 100;
function oldShares(e) {
  const o = {}, ids = (e.inc || []).filter(Boolean); if (!ids.length) return o;
  if (e.mode === 'exact') { ids.forEach(id => o[id] = r2(e.exact?.[id])); return o; }
  const w = ids.map(id => e.mode === 'units' ? Math.max(0, +(e.units?.[id] ?? 1) || 0) : 1), tw = w.reduce((a, b) => a + b, 0); if (!tw) return o;
  let acc = 0; ids.forEach((id, i) => { o[id] = r2(e.amt * w[i] / tw); acc += o[id]; });
  const diff = r2(e.amt - acc); if (diff) { const k = ids[w.findIndex(x => x > 0)]; o[k] = r2(o[k] + diff); }
  return o;
}
const paise = n => toMinor(Number(n || 0), 2);

/** The old app's balances, converted to paise, for comparison. */
export function oldBalances(t) {
  const a = {}; t.members.forEach(m => a[m.id] = 0);
  let adv = 0, fund = 0, exp = 0;
  for (const x of t.adv || []) { adv += paise(x.amt); if (x.mid in a) a[x.mid] += paise(x.amt); }
  for (const e of t.exp || []) {
    exp += paise(e.amt);
    if (e.paidBy === 'fund') fund += paise(e.amt); else if (e.paidBy in a) a[e.paidBy] += paise(e.amt);
    const s = oldShares(e); for (const k in s) if (k in a) a[k] -= paise(s[k]);
  }
  return { balances: a, advances: adv, expenses: exp, cash: adv - fund };
}

/** Import legacy data. Returns a report; trips that fail verification are removed again. */
export async function importLegacy(store, data, source) {
  const report = { source, at: nowIso(), trips: [], ok: true };
  const cats = await store.listCategories();
  const catId = async name => { const c = cats.find(x => x.name.toLowerCase() === String(name || 'Other').toLowerCase()); if (c) return c.id; const id = await store.addCategory(name || 'Other'); cats.push({ id, name }); return id; };
  const existing = new Set((await store.listTrips()).map(t => t.legacy_id).filter(Boolean));

  for (const t of data.trips || []) {
    const r = { legacy_id: t.id, name: t.name, status: 'imported', problems: [] };
    report.trips.push(r);
    if (t.sample) { r.status = 'skipped (sample trip)'; continue; }
    if (existing.has(t.id)) { r.status = 'skipped (already imported)'; continue; }
    let tripId = null;
    try {
      tripId = await store.createTrip({ name: t.name || 'Imported trip', start_date: t.start || null, end_date: t.end || null, currency: 'INR', legacy_id: t.id, skip_organiser: true,
        description: 'Imported from the earlier Trip Splitter app' });
      const map = {};
      const members = t.members || [];
      const hasOrg = members.some(m => m.org);
      for (const [i, m] of members.entries()) {
        let name = String(m.name || '').trim() || `Member ${i + 1}`;
        for (let k = 2; ; k++) { try { map[m.id] = await store.addMember(tripId, { name, phone: m.phone || '', is_organiser: m.org || (!hasOrg && i === 0) }); break; }
          catch (e) { if (e.code !== 'duplicate' || k > 9) throw e; r.problems.push(`Renamed duplicate member “${name}”`); name = `${String(m.name).trim()} (${k})`; if (/number/.test(e.message)) m.phone = ''; } }
      }
      for (const a of t.adv || []) {
        if (!(a.mid in map)) { r.problems.push('An advance for a removed member was skipped'); continue; }
        await store.saveAdvance(tripId, { member_id: map[a.mid], amount_minor: paise(a.amt), date: a.date, mode: String(a.mode || 'Cash').toLowerCase(), note: a.note || '' });
      }
      for (const e of t.exp || []) {
        const inc = (e.inc || []).filter(id => id in map), sh = oldShares(e);
        const legacy_shares = inc.map(id => ({ member_id: map[id], units: e.mode === 'units' ? String(e.units?.[id] ?? 1) : null, exact_minor: e.mode === 'exact' ? paise(sh[id]) : null, share_minor: paise(sh[id]) }));
        const amt = paise(e.amt), s = legacy_shares.reduce((x, y) => x + y.share_minor, 0);
        if (s !== amt && legacy_shares.length) { legacy_shares[0].share_minor += amt - s; r.problems.push(`“${e.desc || e.cat}”: ${amt - s} paise rounding moved to the first member`); }
        const exact = {}; legacy_shares.forEach(x => exact[x.member_id] = x.share_minor);
        await store.saveExpense(tripId, {
          date: e.date, category_id: await catId(e.cat), description: e.desc || '', original_amount_minor: amt, original_currency_code: 'INR',
          paid_by_type: e.paidBy === 'fund' ? 'fund' : 'member', paid_by_member_id: e.paidBy === 'fund' ? null : map[e.paidBy], payment_mode: 'cash',
          split_mode: e.mode === 'exact' ? 'exact' : e.mode === 'units' ? 'units' : 'equal', included: inc.map(id => map[id]),
          units: Object.fromEntries(inc.map(id => [map[id], String(e.units?.[id] ?? 1)])), exact, legacy_shares
        });
      }
      // Verify against the old calculation
      const old = oldBalances(t), { calc } = await store.compute(tripId);
      const chk = (label, a, b) => { if (a !== b) r.problems.push(`MISMATCH ${label}: old ${a}, new ${b}`); };
      chk('total advances', old.advances, calc.totals.advances);
      chk('total expenses', old.expenses, calc.totals.expenses);
      chk('cash in hand', old.cash, calc.totals.cash);
      for (const m of t.members || []) if (map[m.id]) chk(`balance of ${m.name}`, old.balances[m.id], calc.members.find(x => x.id === map[m.id])?.balance);
      if (!calc.reconciled) r.problems.push(...calc.problems.map(p => 'MISMATCH ' + p));
      r.totals = { advances: calc.totals.advances, expenses: calc.totals.expenses, cash: calc.totals.cash, members: (t.members || []).length, advance_count: (t.adv || []).length, expense_count: (t.exp || []).length };
      if (r.problems.some(p => p.startsWith('MISMATCH'))) throw new Error('Verification failed');
      // Old "settled" ticks are kept as information only: they were not payments.
      const flags = Object.entries(t.settled || {}).filter(([mid]) => map[mid]);
      if (flags.length) await store.tx(async d => { for (const [mid, bal] of flags) await d.run('INSERT OR REPLACE INTO legacy_settled_flags (trip_id, member_id, balance_minor) VALUES (?,?,?)', [tripId, map[mid], paise(bal)]); });
      r.settled_flags = flags.length;
      r.trip_id = tripId;
    } catch (e) {
      r.status = 'failed'; r.error = e.message; report.ok = false;
      if (tripId) await store.deleteTrip(tripId);
    }
  }
  await store.tx(d => d.run('INSERT INTO legacy_imports (id, at, source, original_json, report_json) VALUES (?,?,?,?,?)', [uid(), report.at, source, JSON.stringify(data), JSON.stringify(report)]));
  return report;
}
