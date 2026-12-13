// Backups for the iPhone / browser web app. Same ZIP format as the Android app (BackupEngine.java):
// manifest.json + database/tripsplitter.db + receipts/* + photos/*, so a backup restores on either.
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { getSqlJs, webKV, webFiles, webDbBytes, flushWebDb, freezeWebDb, plainSqlite } from './platform.js';

export const FORMAT = 'tripsplitter-backup', FORMAT_VERSION = 1;
const KEEP = 3;   // backups kept inside the web app's own storage

async function sha256(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** Integrity, schema version, counts and money totals of a database file (as BackupEngine.inspectDatabase). */
export async function inspectDatabase(bytes) {
  const SQL = await getSqlJs(); let db;
  try { db = new SQL.Database(plainSqlite(bytes)); } catch (e) { return { integrity: 'not a database: ' + e.message, integrity_ok: false, schema_version: 0, counts: {}, totals: [] }; }
  try {
    const one = q => db.exec(q)[0]?.values[0]?.[0];
    const integrity = String(one('PRAGMA integrity_check'));
    const out = { integrity, integrity_ok: integrity.toLowerCase() === 'ok', schema_version: Number(one('SELECT COALESCE(MAX(version),0) FROM schema_migrations')) || 0, counts: {}, totals: [] };
    for (const t of ['trips', 'members', 'advances', 'expenses', 'settlements', 'expense_receipts']) out.counts[t] = Number(one(`SELECT COUNT(*) FROM ${t}`));
    const r = db.exec(`SELECT t.base_currency_code, COUNT(*),
        COALESCE(SUM((SELECT SUM(amount_minor) FROM advances a WHERE a.trip_id=t.id)),0),
        COALESCE(SUM((SELECT SUM(converted_amount_minor) FROM expenses e WHERE e.trip_id=t.id)),0)
      FROM trips t GROUP BY t.base_currency_code`)[0];
    for (const v of r?.values || []) out.totals.push({ currency: v[0], trips: Number(v[1]), advances_minor: Number(v[2]), expenses_minor: Number(v[3]) });
    return out;
  } catch (e) { return { integrity: e.message, integrity_ok: false, schema_version: 0, counts: {}, totals: [] }; }
  finally { db.close(); }
}

const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

/** Build a checked backup ZIP of everything. Returns { name, bytes, manifest }. */
export async function createWebBackup(kind = 'manual', appVersion = '') {
  await flushWebDb();
  const db = webDbBytes(); if (!db) throw new Error('The database is not open.');
  const check = await inspectDatabase(db);
  if (!check.integrity_ok) throw new Error('The data failed its check, so no backup was made: ' + check.integrity);
  const files = {}, receipts = [], photos = [];
  for (const k of await webFiles.keys()) {
    const key = String(k), f = await webFiles.get(key); if (!f) continue;
    if (key.startsWith('receipts/')) receipts.push(key.slice(9)); else if (key.startsWith('photos/')) photos.push(key.slice(7)); else continue;
    files[key] = [f.data, { level: 0 }];
  }
  const manifest = { format: FORMAT, format_version: FORMAT_VERSION, created_at: new Date().toISOString(), kind, app_version: appVersion, schema_version: check.schema_version,
    db_file: 'database/tripsplitter.db', db_size: db.length, db_sha256: await sha256(db), counts: check.counts, totals: check.totals, receipts, photos, made_on: 'web' };
  const bytes = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest, null, 2)), 'database/tripsplitter.db': db, ...files });
  const v = await inspectWebBackup(bytes, Infinity);   // verify what was written before anyone relies on it
  if (!v.valid) throw new Error('New backup failed verification: ' + v.errors.join('; '));
  return { name: `TripSplitter-backup-${stamp()}${kind === 'safety' ? '-safety' : ''}.zip`, bytes, manifest };
}

/** Unpack and check a backup ZIP (same checks as the Android app). */
export async function inspectWebBackup(bytes, maxSchema) {
  const errors = []; let entries = {}, manifest = null, check = null;
  try { entries = unzipSync(new Uint8Array(bytes)); } catch { return { valid: false, errors: ['This file is not a ZIP backup.'], manifest: null, check: null, receipt_count: 0 }; }
  for (const n of Object.keys(entries)) if (n.includes('..') || n.startsWith('/')) errors.push('Unsafe file name in backup: ' + n);
  if (!entries['manifest.json']) errors.push('manifest.json is missing: this is not a Trip Splitter backup.');
  else {
    try { manifest = JSON.parse(strFromU8(entries['manifest.json'])); } catch { errors.push('manifest.json cannot be read.'); }
    if (manifest && manifest.format !== FORMAT) errors.push('This is not a Trip Splitter backup.');
    if (manifest && manifest.format_version > FORMAT_VERSION) errors.push('This backup was made by a newer app version. Update the app first.');
  }
  const db = entries['database/tripsplitter.db'];
  if (!db) errors.push('The database file is missing from the backup.');
  const receipts = Object.keys(entries).filter(n => n.startsWith('receipts/') && n.length > 9);
  if (db && manifest) {
    if ((await sha256(db)) !== manifest.db_sha256) errors.push('The database file is damaged (checksum does not match).');
    check = await inspectDatabase(db);
    if (!check.integrity_ok) errors.push('The database inside the backup is damaged: ' + check.integrity);
    if (check.schema_version > maxSchema) errors.push('This backup needs a newer version of the app.');
    for (const r of manifest.receipts || []) if (!entries['receipts/' + r]) errors.push('Receipt missing from backup: ' + r);
  }
  return { valid: !errors.length, errors, manifest, check, receipt_count: receipts.length, size: bytes.length, web: true, entries };
}

const typeOf = n => (/\.png$/i.test(n) ? 'image/png' : /\.webp$/i.test(n) ? 'image/webp' : 'image/jpeg');

/** Replace all data with a checked backup. A safety backup of the current data is kept first. Caller reloads the page. */
export async function restoreWebBackup(preview, appVersion = '') {
  if (!preview?.valid) throw new Error('This backup did not pass its checks.');
  let safety = null;
  try { safety = await createWebBackup('safety', appVersion); await keepBackup(safety); } catch { /* current data unreadable: still restore */ }
  await freezeWebDb();
  const e = preview.entries, list = [];
  for (const n of Object.keys(e)) if ((n.startsWith('receipts/') || n.startsWith('photos/')) && !n.endsWith('/')) list.push({ key: n, type: typeOf(n), data: e[n] });
  await webFiles.replaceAll(list);
  await webKV.set('db', plainSqlite(e['database/tripsplitter.db']));
  return { restored: true, safety_backup: safety?.name || null };
}

/** Keep a copy inside the web app's storage (newest KEEP copies). */
export async function keepBackup(b) {
  await webKV.set('bk:' + b.name, { name: b.name, at: b.manifest.created_at, size: b.bytes.length, bytes: b.bytes });
  const ks = (await webKV.keys()).map(String).filter(k => k.startsWith('bk:')).sort();
  for (const k of ks.slice(0, Math.max(0, ks.length - KEEP))) await webKV.del(k);
}
export async function listKeptBackups() {
  const out = [];
  for (const k of (await webKV.keys()).map(String).filter(k => k.startsWith('bk:')).sort().reverse()) { const b = await webKV.get(k); if (b) out.push({ key: k, name: b.name, at: b.at, size: b.size }); }
  return out;
}
export async function keptBackupBytes(key) { return (await webKV.get(key))?.bytes || null; }
