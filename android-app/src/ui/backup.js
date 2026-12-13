// Backup & restore screens (manual ZIP backup, restore with preview, daily automatic backup, legacy import).
import { S, money, dmy } from './ctx.js';
import { esc, $, sheet, confirmDlg, alertDlg, toast } from './ui.js';
import { isNative, TripNative, shareNativePath, pickFile, shareFile, readNativeText, appVersion, flushWebDb } from '../platform/platform.js';
import { createWebBackup, inspectWebBackup, restoreWebBackup, keepBackup, listKeptBackups, keptBackupBytes } from '../platform/webbackup.js';
import { extractLegacy, importLegacy, LEGACY_KEY } from '../core/legacy.js';
import { SCHEMA_VERSION } from '../db/schema.js';

const when = iso => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? iso : `${dmy(d.toISOString().slice(0, 10))} ${d.toTimeString().slice(0, 5)}`; };

export async function backupSettings() {
  if (!isNative) {
    const ok = (await S.store.backupHistory(50)).find(h => h.status === 'ok' && h.kind !== 'safety');
    return { enabled: false, unsupported: true, web: true, lastOkAt: ok?.at, log: [] };
  }
  try { return await TripNative.getBackupSettings(); } catch (e) { return { error: e.message, log: [] }; }
}

/** Copy native backup results into the backup_history table (once each). */
export async function syncBackupLog() {
  if (!isNative) return;
  const s = await backupSettings(), have = new Set((await S.store.backupHistory(200)).map(r => r.at + '|' + r.file_name));
  for (const r of (s.log || []).slice().reverse()) {
    if (have.has(r.at + '|' + r.file_name)) continue;
    const kind = ['manual', 'auto', 'safety'].includes(r.kind) ? r.kind : 'manual';
    await S.store.logBackup({ at: r.at, kind, location: r.location, file_name: r.file_name, size_bytes: r.size_bytes, status: r.status === 'ok' ? 'ok' : 'failed', error: r.error });
  }
}

export async function renderBackupScreen() {
  const s = await backupSettings(), hist = await S.store.backupHistory(15);
  const folder = s.folderName ? `<b>${esc(s.folderName)}</b>` : '<span class="neg">Not chosen — backups stay inside the app and are deleted if the app is uninstalled.</span>';
  return `<h2 style="margin-top:4px">Backup</h2>
    ${s.web ? '<p class="hint" style="margin-top:0">Tap <b>Back up and share</b> and choose <b>Save to Files</b> (iCloud Drive) or send it to yourself on WhatsApp. Your data lives only on this phone, so do this after each trip day. The same backup file can be restored in the Android app too.</p>' : ''}
    <div class="card">
      <div class="lab">Last successful backup</div><div style="font-size:22px;font-weight:800">${when(s.lastOkAt)}</div>
      ${s.lastErrorAt && (!s.lastOkAt || s.lastErrorAt > s.lastOkAt) ? `<p class="warn">Last attempt failed (${when(s.lastErrorAt)}): ${esc(s.lastError)}</p>` : ''}
      <div class="acts"><button class="btn pri" data-act="bk-now">Back up now</button><button class="btn" data-act="bk-share">Back up and share</button></div>
      <div class="acts"><button class="btn" data-act="bk-restore">Restore from file (ZIP, JSON or HTML)</button><button class="btn ghost" data-act="bk-private">Backups in app storage</button></div>
    </div>
    ${s.web ? '' : `<h2>Daily automatic backup</h2>
    <div class="card">
      <label class="chk"><input type="checkbox" id="bk-en"${s.enabled ? ' checked' : ''}${s.unsupported ? ' disabled' : ''}> Back up every day</label>
      <div class="two"><label class="f">Time<select id="bk-hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === (s.hour ?? 21) ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select></label>
      <label class="f">Keep last<select id="bk-keep">${[3, 5, 7, 10, 14, 30].map(k => `<option${k === (s.keep ?? 10) ? ' selected' : ''}>${k}</option>`).join('')}</select></label></div>
      <p>Backup folder: ${folder}</p>
      <div class="acts"><button class="btn" data-act="bk-folder">${s.folderName ? 'Change folder' : 'Choose folder'}</button>${s.folderName ? '<button class="btn ghost" data-act="bk-nofolder">Stop using folder</button>' : ''}<button class="btn ghost" data-act="bk-auto-now">Run automatic backup now</button></div>
      <p class="hint" style="margin:0">Choose a folder such as Download or a Google Drive folder so backups survive if the app is removed. Older automatic backups beyond the number kept are deleted only after a new one has been checked; at least two are always kept.</p>
    </div>
`}
    <h2>Backup history</h2>
    <div class="list">${hist.map(h => `<div class="item"><span><b>${esc(h.kind)}</b> ${h.status === 'ok' ? '<span class="chip green">ok</span>' : '<span class="chip red">failed</span>'}</span><span class="num">${when(h.at)}</span><small>${esc(h.file_name || '')} ${h.size_bytes ? '· ' + Math.round(h.size_bytes / 1024) + ' KB' : ''} ${esc(h.location || '')} ${h.error ? '· ' + esc(h.error) : ''}</small></div>`).join('') || '<p class="empty">No backups yet.</p>'}</div>
    <h2>Import from the earlier app</h2>
    <div class="card"><p style="margin-top:0">Bring in trips from the earlier Trip Splitter (HTML or web version). In the old app, tap <b>Save to phone</b> or <b>Backup</b>, then choose that file here. Amounts and shares are copied exactly and checked against the old totals.</p>
      <div class="acts"><button class="btn" data-act="legacy-file">Choose old app file (.html or .json)</button></div></div>`;
}

export async function backupAction(act) {
  const st = S.store;
  if (act === 'bk-now' || act === 'bk-share') {
    if (!isNative) {
      toast('Making backup…', 6000);
      let b;
      try { b = await createWebBackup('manual', (await appVersion()).version); await keepBackup(b); }
      catch (e) { await st.logBackup({ kind: 'manual', location: 'this phone', status: 'failed', error: e.message }); throw e; }
      await st.logBackup({ kind: 'manual', location: 'this phone', file_name: b.name, size_bytes: b.bytes.length, status: 'ok', manifest: b.manifest });
      const how = await shareFile(b.name, b.bytes, 'application/zip');
      toast(how === 'cancelled' ? 'Backup kept in the app only — share it to keep a safe copy' : 'Backup ready', 4000);
      return S.refresh();
    }
    toast('Making backup…', 6000);
    const r = await TripNative.createBackup({ kind: 'manual' });
    await syncBackupLog();
    if (act === 'bk-share') await shareNativePath(r.path, r.name);
    else toast(`Backup saved: ${r.location}`, 4000);
    await S.refresh(); return;
  }
  if (act === 'bk-restore' || act === 'bk-private') {
    if (!isNative) {
      let bytes, name = 'backup';
      if (act === 'bk-restore') {
        const f = await pickFile(); if (!f) return;
        bytes = new Uint8Array(await f.arrayBuffer()); name = f.name;
        if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return importFromText(new TextDecoder().decode(bytes), f.name);
      } else {
        const kept = await listKeptBackups();
        if (!kept.length) { await alertDlg('There are no backups in app storage yet.'); return; }
        const key = await new Promise(res => { let c = null; const h = sheet({ title: 'Backups in app storage', body: `<div class="list">${kept.map(f => `<div class="item" data-p="${esc(f.key)}"><b>${esc(f.name)}</b><span class="num">${Math.round(f.size / 1024)} KB</span></div>`).join('')}</div>`,
          onMount(el) { el.addEventListener('click', e => { const it = e.target.closest('[data-p]'); if (it) { c = it.dataset.p; h.close(); } }); }, onClose: () => res(c) }); });
        if (!key) return;
        bytes = await keptBackupBytes(key);
      }
      return restorePreview(await inspectWebBackup(bytes, SCHEMA_VERSION), name);
    }
    let preview;
    if (act === 'bk-restore') {
      try { preview = await TripNative.pickBackupFile({ maxSchema: SCHEMA_VERSION }); } catch (e) { if (/cancel/i.test(e.message || e.code || '')) return; throw e; }
      if (preview.notZip) return importFromText(await readNativeText(preview.path), 'backup file');
    }
    else {
      const { files } = await TripNative.listPrivateBackups();
      if (!files.length) { await alertDlg('There are no backups in app storage yet.'); return; }
      const path = await new Promise(res => { let c = null; const h = sheet({ title: 'Backups in app storage', body: `<div class="list">${files.map(f => `<div class="item" data-p="${esc(f.path)}"><b>${esc(f.name)}</b><span class="num">${Math.round(f.size / 1024)} KB</span></div>`).join('')}</div>`,
        onMount(el) { el.addEventListener('click', e => { const it = e.target.closest('[data-p]'); if (it) { c = it.dataset.p; h.close(); } }); }, onClose: () => res(c) }); });
      if (!path) return;
      preview = await TripNative.inspectBackup({ path, maxSchema: SCHEMA_VERSION });
    }
    return restorePreview(preview);
  }
  if (act === 'bk-folder') { try { await TripNative.chooseBackupFolder(); toast('Backup folder saved'); } catch (e) { if (!/cancel/i.test(e.message || '')) throw e; } return S.refresh(); }
  if (act === 'bk-nofolder') { await TripNative.clearBackupFolder(); return S.refresh(); }
  if (act === 'bk-auto-now') { toast('Running automatic backup…', 6000); const r = await TripNative.runAutoBackupNow(); await syncBackupLog(); toast(r.ok ? 'Automatic backup done' : 'Automatic backup failed: ' + (r.error || ''), 5000); return S.refresh(); }
  if (act === 'legacy-file') return legacyFromFile();
}

export async function saveAutoSettings() {
  if (!isNative) return;
  await TripNative.setAutoBackup({ enabled: $('#bk-en').checked, hour: +$('#bk-hour').value, keep: +$('#bk-keep').value });
  toast('Automatic backup settings saved');
}

function restorePreview(p) {
  const m = p.manifest || {}, c = p.check?.counts || {}, totals = p.check?.totals || [];
  sheet({
    title: 'Restore backup',
    body: `${p.valid ? '<p class="okbox">This backup passed all checks.</p>' : `<div class="warn"><b>This backup cannot be restored:</b><br>${(p.errors || []).map(esc).join('<br>')}</div>`}
      <table><tbody>
        <tr><td>Made on</td><td class="num">${when(m.created_at)}</td></tr><tr><td>Type</td><td class="num">${esc(m.kind || '')}</td></tr>
        <tr><td>App version</td><td class="num">${esc(m.app_version || '')}</td></tr><tr><td>Trips</td><td class="num">${c.trips ?? '—'}</td></tr>
        <tr><td>Members</td><td class="num">${c.members ?? '—'}</td></tr><tr><td>Advances</td><td class="num">${c.advances ?? '—'}</td></tr>
        <tr><td>Expenses</td><td class="num">${c.expenses ?? '—'}</td></tr><tr><td>Settlements</td><td class="num">${c.settlements ?? '—'}</td></tr>
        <tr><td>Receipt photos</td><td class="num">${p.receipt_count ?? 0}</td></tr>
        ${totals.map(t => `<tr><td>${esc(t.currency)} trips (${t.trips})</td><td class="num">adv ${money(t.advances_minor, t.currency)}<br>exp ${money(t.expenses_minor, t.currency)}</td></tr>`).join('')}
      </tbody></table>
      <p class="warn">Restoring <b>replaces all data</b> in the app with this backup. A safety backup of the current data is made first.</p>`,
    actions: p.valid ? [{ label: 'Restore this backup', cls: 'danger', onClick: async h => {
      if (!(await confirmDlg('Replace all current trips with this backup? A safety backup of the current data is made first.', { ok: 'Restore', danger: true }))) return;
      if (p.web) {
        const r = await restoreWebBackup(p, (await appVersion()).version);
        await flushWebDb(); await S.closeDb();
        try { sessionStorage.setItem('ts.restored', r.safety_backup || '-'); } catch { /* fine */ }
        location.reload(); return;
      }
      await S.closeDb();
      let r;
      try { r = await TripNative.restoreBackup({ token: p.token, maxSchema: SCHEMA_VERSION }); }
      finally { await S.openDb(); }
      h.close(); S.view = 'home'; S.tripId = null; await syncBackupLog(); await S.refresh();
      await alertDlg(`Backup restored.${r.safety_backup ? `\n\nYour previous data was saved first as ${r.safety_backup}.` : ''}`, 'Restore complete');
    } }] : []
  });
}

async function legacyFromFile() {
  const f = await pickFile('.html,.htm,.json,text/html,application/json');
  if (!f) return;
  return importFromText(await f.text(), f.name);
}

/** JSON or HTML from the old app -> legacy import; anything else gets a clear message. */
async function importFromText(text, source) {
  const data = extractLegacy(text);
  if (data) return runLegacy(data, source);
  let fmt = ''; try { fmt = JSON.parse(text)?.format || ''; } catch { /* not JSON */ }
  if (fmt === 'tripsplitter-db-json') { await alertDlg('This is an old data export, not a backup. Use a backup ZIP made with "Back up now" in this app.'); return; }
  await alertDlg('No trip data was found in that file.\n\nChoose either a Trip Splitter backup ZIP (made with "Back up now"), or a file from the old app made with "Save to phone" (.html) or "Backup" (.json).', 'Cannot read this file');
}

export async function runLegacy(data, source) {
  const real = data.trips.filter(t => !t.sample);
  if (!real.length) { await alertDlg('That file only has the sample trip.'); return; }
  if (!(await confirmDlg(`Import ${real.length} trip${real.length > 1 ? 's' : ''} from the earlier app (${real.map(t => t.name).join(', ')})? Trips already imported are skipped.`, { ok: 'Import' }))) return;
  const rep = await importLegacy(S.store, data, source);
  await S.refresh();
  const lines = rep.trips.filter(t => !/sample/.test(t.status)).map(t => `• ${t.name}: ${t.status}${t.totals ? ` — ${t.totals.members} members, ${t.totals.advance_count} advances, ${t.totals.expense_count} expenses, totals verified` : ''}${t.error ? ' — ' + t.error : ''}${t.settled_flags ? `\n   ${t.settled_flags} old “settled” tick(s) kept as notes; record real payments in Settle.` : ''}${t.problems?.length ? '\n   ' + t.problems.join('\n   ') : ''}`);
  await alertDlg(lines.join('\n'), rep.ok ? 'Import complete' : 'Import finished with problems');
}

/** On first start, offer to import data left by the web version in this WebView (rare on a fresh install). */
export async function checkLegacyStorage() {
  if (await S.store.getSetting('legacy_storage_checked', false)) return;
  let raw = null; try { raw = localStorage.getItem(LEGACY_KEY); } catch { /* none */ }
  await S.store.setSetting('legacy_storage_checked', true);
  const data = raw && extractLegacy(raw);
  if (data && data.trips.some(t => !t.sample)) await runLegacy(data, 'localStorage ' + LEGACY_KEY); // the original key is left untouched
}
