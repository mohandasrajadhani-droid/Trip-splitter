// Native features with browser fallbacks (the browser preview is only for development).
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { App } from '@capacitor/app';
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { nativeDriver, sqljsDriver } from '../db/drivers.js';

export const isNative = Capacitor.isNativePlatform();
export const TripNative = registerPlugin('TripNative');
export { App };

const WEB_DB_KEY = 'ts.webdb';      // older browser builds kept the database here (base64)

// ---------- browser storage (iPhone / web app): IndexedDB ----------
let idbP = null;
function idb() {
  return idbP ||= new Promise((res, rej) => {
    const r = indexedDB.open('tripsplitter-web', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('files'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbDo(store, mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode); const r = fn(t.objectStore(store));
    t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Storage write cancelled'));
  });
}
/** Key-value store (database bytes, kept backups). */
export const webKV = {
  get: k => idbDo('kv', 'readonly', s => s.get(k)),
  set: (k, v) => idbDo('kv', 'readwrite', s => s.put(v, k)),
  del: k => idbDo('kv', 'readwrite', s => s.delete(k)),
  keys: () => idbDo('kv', 'readonly', s => s.getAllKeys())
};
/** Files: 'receipts/<name>' and 'photos/<name>' -> { type, data: Uint8Array }. */
export const webFiles = {
  get: k => idbDo('files', 'readonly', s => s.get(k)),
  set: (k, type, data) => idbDo('files', 'readwrite', s => s.put({ type, data }, k)),
  del: k => idbDo('files', 'readwrite', s => s.delete(k)),
  keys: () => idbDo('files', 'readonly', s => s.getAllKeys()),
  /** Replace every file in one step (restore). */
  replaceAll: list => idbDo('files', 'readwrite', s => { s.clear(); for (const f of list) s.put({ type: f.type, data: f.data }, f.key); })
};

let sqlP = null;
/** sql.js (SQLite compiled to WebAssembly), loaded once. */
export function getSqlJs() {
  return sqlP ||= Promise.all([import('sql.js/dist/sql-wasm.js'), import('sql.js/dist/sql-wasm.wasm?url')])
    .then(([{ default: initSqlJs }, { default: wasmUrl }]) => initSqlJs({ locateFile: () => wasmUrl }));
}

let webDriver = null, pendingDb = null, writing = null, frozen = false;
function saveWebDb(bytes) {
  if (frozen) return;
  pendingDb = bytes;
  if (!writing) writing = (async () => {
    while (pendingDb) { const b = pendingDb; pendingDb = null; try { await webKV.set('db', b); } catch (e) { console.warn('Could not save', e); } }
    writing = null;
  })();
}
/** Wait until the latest change is on disk (before a reload or a restore). */
export async function flushWebDb() { while (writing) await writing; }
/** Stop saving the live database (a restore is about to replace it; the page reloads next). */
export async function freezeWebDb() { await flushWebDb(); frozen = true; }
/** Exact bytes of the live browser database. */
export const webDbBytes = () => webDriver?.exportBytes();

/** A database file from another device may be in WAL mode; with no -wal file beside it, mark it as a normal file. */
export function plainSqlite(bytes) {
  const b = new Uint8Array(bytes);
  if (b.length > 100 && b[18] === 2 && b[19] === 2) { b[18] = 1; b[19] = 1; }
  return b;
}

/** Open the database: native SQLite on Android, sql.js saved in IndexedDB on iPhone and in browsers. */
export async function openDriver() {
  if (isNative) return nativeDriver({ CapacitorSQLite, SQLiteConnection });
  const SQL = await getSqlJs();
  let bytes = null, fromLegacy = false;
  try { bytes = await webKV.get('db'); } catch { /* no IndexedDB */ }
  if (!bytes) { try { const b64 = localStorage.getItem(WEB_DB_KEY); if (b64) { bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); fromLegacy = true; } } catch { /* fresh */ } }
  try { navigator.storage?.persist?.(); } catch { /* not offered */ }
  webDriver = await sqljsDriver({ initSqlJs: async () => SQL, bytes: bytes ? plainSqlite(bytes) : null, onChange: saveWebDb });
  if (fromLegacy) { saveWebDb(webDriver.exportBytes()); await flushWebDb(); try { if (await webKV.get('db')) localStorage.removeItem(WEB_DB_KEY); } catch { /* keep it */ } }
  addEventListener('pagehide', () => { try { if (webDriver && !frozen) saveWebDb(webDriver.exportBytes()); } catch { /* closed */ } });
  return webDriver;
}

/** Make a small JPEG from a picked image (keeps phone storage low). */
async function shrinkImage(file, max, quality) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
    return { type: 'image/jpeg', data: new Uint8Array(await blob.arrayBuffer()) };
  } catch { return { type: file.type || 'image/jpeg', data: new Uint8Array(await file.arrayBuffer()) }; }
}
const blobUrl = f => URL.createObjectURL(new Blob([f.data], { type: f.type || 'image/jpeg' }));

// ---------- sharing and exports ----------
export async function shareText(title, text) {
  if (isNative) { await Share.share({ title, text, dialogTitle: title }); return 'shared'; }
  if (navigator.share) { try { await navigator.share({ title, text }); return 'shared'; } catch (e) { if (e?.name === 'AbortError') return 'cancelled'; } }
  try { await navigator.clipboard.writeText(text); return 'copied'; } catch { return 'failed'; }
}

const b64FromBytes = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };

/** Save a generated file (CSV text, PDF bytes) and open the share sheet so it can go to WhatsApp, Drive, Files… */
export async function shareFile(name, data, mime) {
  if (isNative) {
    const isText = typeof data === 'string';
    const r = await Filesystem.writeFile({ path: 'exports/' + name, data: isText ? data : b64FromBytes(data), directory: Directory.Cache, recursive: true, ...(isText ? { encoding: 'utf8' } : {}) });
    await Share.share({ title: name, files: [r.uri], dialogTitle: name });
    return 'shared';
  }
  const blob = new Blob([data], { type: mime });
  // iPhone and Android browsers: the share sheet (Save to Files, WhatsApp, Drive…)
  try {
    const file = new File([blob], name, { type: mime });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return 'shared'; }
  } catch (e) { if (e?.name === 'AbortError') return 'cancelled'; /* gesture expired: fall back to a download */ }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'downloaded';
}

/** Read a text file the native layer copied into the app cache. */
export async function readNativeText(path) { const r = await Filesystem.readFile({ path: 'file://' + path, encoding: 'utf8' }); return r.data; }

export async function shareNativePath(path, title) {
  if (!isNative) return 'unsupported';
  await Share.share({ title, files: ['file://' + path], dialogTitle: title });
  return 'shared';
}

// ---------- receipts ----------
const RECEIPT_DIR = 'receipts';
/** Take or choose a photo and store it privately. Returns {file_name, mime, size_bytes} or null if cancelled. */
export async function captureReceipt(fromCamera) {
  if (isNative) {
    let p;
    try { p = await Camera.getPhoto({ source: fromCamera ? CameraSource.Camera : CameraSource.Photos, resultType: CameraResultType.Base64, quality: 70, width: 1600, correctOrientation: true, saveToGallery: false }); }
    catch (e) { if (/cancel/i.test(e?.message || '')) return null; throw e; }
    const ext = (p.format || 'jpeg').replace('jpg', 'jpeg'), name = `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext === 'jpeg' ? 'jpg' : ext}`;
    await Filesystem.writeFile({ path: `${RECEIPT_DIR}/${name}`, data: p.base64String, directory: Directory.Data, recursive: true });
    return { file_name: name, mime: 'image/' + ext, size_bytes: Math.round(p.base64String.length * 0.75) };
  }
  const f = await pickFile('image/*', fromCamera ? 'environment' : undefined); if (!f) return null;
  const name = `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.jpg`, img = await shrinkImage(f, 1600, 0.7);
  await webFiles.set(`${RECEIPT_DIR}/${name}`, img.type, img.data);
  webReceipts.set(name, blobUrl(img));
  return { file_name: name, mime: img.type, size_bytes: img.data.length };
}
const webReceipts = new Map();
export async function receiptSrc(fileName) {
  if (isNative) { const u = await Filesystem.getUri({ path: `${RECEIPT_DIR}/${fileName}`, directory: Directory.Data }); return Capacitor.convertFileSrc(u.uri); }
  if (webReceipts.has(fileName)) return webReceipts.get(fileName);
  const f = await webFiles.get(`${RECEIPT_DIR}/${fileName}`).catch(() => null); if (!f) return '';
  const u = blobUrl(f); webReceipts.set(fileName, u); return u;
}
export async function deleteReceiptFiles(names) {
  if (!isNative) { for (const n of names || []) { try { await webFiles.del(`${RECEIPT_DIR}/${n}`); } catch { /* gone */ } } return; }
  for (const n of names || []) { try { await Filesystem.deleteFile({ path: `${RECEIPT_DIR}/${n}`, directory: Directory.Data }); } catch { /* already gone */ } }
}
export async function shareReceipt(fileName) {
  if (!isNative) { const f = await webFiles.get(`${RECEIPT_DIR}/${fileName}`); if (f) await shareFile(fileName, f.data, f.type); return; }
  const u = await Filesystem.getUri({ path: `${RECEIPT_DIR}/${fileName}`, directory: Directory.Data });
  await Share.share({ files: [u.uri], dialogTitle: 'Receipt' });
}

// ---------- files from the device ----------
/** Let the user pick a file through the system picker. Resolves to a File or null. */
export function pickFile(accept, capture) {
  return new Promise(resolve => {
    const i = document.createElement('input'); i.type = 'file';
    // Android WebViews often grey out files for extension filters like ".json", so only image filters are passed on.
    if (accept && (!isNative || /^image\//.test(accept))) i.accept = accept; if (capture) i.setAttribute('capture', capture); i.style.display = 'none';
    i.onchange = () => { resolve(i.files?.[0] || null); i.remove(); };
    i.addEventListener('cancel', () => { resolve(null); i.remove(); });
    document.body.appendChild(i); i.click();
  });
}

// ---------- contacts ----------
export const canPickContact = isNative;
export async function pickContact() {
  try { return await TripNative.pickContact(); } catch (e) { if (e?.code === 'CANCELLED' || /cancel/i.test(e?.message || '')) return null; throw e; }
}

export async function appVersion() {
  if (!isNative) return { version: (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '') + ' (web app)', build: '' };
  const i = await App.getInfo(); return { version: i.version, build: i.build, id: i.id };
}

/** Update the home-screen widget text (Android only). */
export async function updateWidget(data) { if (!isNative) return; try { await TripNative.updateWidget(data); } catch { /* widget not available */ } }

// ---------- member photos ----------
const PHOTO_DIR = 'photos';
let dataBase = null;            // file:// URI of the app's data folder, resolved once
const webPhotos = new Map();    // browser preview only
export async function initPhotos() {
  if (isNative && !dataBase) { try { dataBase = (await Filesystem.getUri({ path: '', directory: Directory.Data })).uri.replace(/\/$/, ''); } catch { /* unavailable */ } }
  if (!isNative) {
    for (const u of webPhotos.values()) URL.revokeObjectURL(u);
    webPhotos.clear();
    try { for (const k of await webFiles.keys()) if (String(k).startsWith(PHOTO_DIR + '/')) { const f = await webFiles.get(k); if (f) webPhotos.set(k.slice(PHOTO_DIR.length + 1), blobUrl(f)); } } catch { /* no storage */ }
  }
}
/** Synchronous image URL for a stored photo ('' if none). */
export function photoUrl(file) {
  if (!file) return '';
  if (!isNative) return webPhotos.get(file) || '';
  return dataBase ? Capacitor.convertFileSrc(`${dataBase}/${PHOTO_DIR}/${file}`) : '';
}
const newPhotoName = ext => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
/** Save a base64 JPEG/PNG (e.g. from a contact) as a member photo; returns the file name. */
export async function savePhotoBase64(b64, ext = 'jpg') {
  const name = newPhotoName(ext);
  if (isNative) await Filesystem.writeFile({ path: `${PHOTO_DIR}/${name}`, data: b64, directory: Directory.Data, recursive: true });
  else {
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), type = ext === 'png' ? 'image/png' : 'image/jpeg';
    await webFiles.set(`${PHOTO_DIR}/${name}`, type, data); webPhotos.set(name, blobUrl({ type, data }));
  }
  return name;
}
/** Take or choose a member photo (square-ish, small). Returns file name or null. */
export async function captureMemberPhoto(fromCamera, size = 400) {
  if (isNative) {
    let p;
    try { p = await Camera.getPhoto({ source: fromCamera ? CameraSource.Camera : CameraSource.Photos, resultType: CameraResultType.Base64, quality: 75, width: size, height: size, correctOrientation: true, saveToGallery: false }); }
    catch (e) { if (/cancel/i.test(e?.message || '')) return null; throw e; }
    return savePhotoBase64(p.base64String, (p.format || 'jpeg') === 'png' ? 'png' : 'jpg');
  }
  const f = await pickFile('image/*', fromCamera ? 'user' : undefined); if (!f) return null;
  const name = newPhotoName('jpg'), img = await shrinkImage(f, size, 0.8);
  await webFiles.set(`${PHOTO_DIR}/${name}`, img.type, img.data); webPhotos.set(name, blobUrl(img)); return name;
}
export async function deletePhotoFiles(names) {
  if (!isNative) { for (const n of names || []) if (n) { try { await webFiles.del(`${PHOTO_DIR}/${n}`); webPhotos.delete(n); } catch { /* gone */ } } return; }
  for (const n of names || []) if (n) { try { await Filesystem.deleteFile({ path: `${PHOTO_DIR}/${n}`, directory: Directory.Data }); } catch { /* gone */ } }
}

// ---------- speech (offline text-to-speech) ----------
/** Speak text in 'en' or 'ml'. Returns 'ok', or 'no-voice' when the phone has no voice for that language. */
export async function speak(text, lang = 'en') {
  const tag = lang === 'ml' ? 'ml-IN' : 'en-IN';
  if (isNative) {
    try { await TextToSpeech.stop(); } catch { /* idle */ }
    if (lang === 'ml') { try { const r = await TextToSpeech.isLanguageSupported({ lang: tag }); if (!r?.supported) return 'no-voice'; } catch { /* unknown: try anyway */ } }
    await TextToSpeech.speak({ text, lang: tag, rate: 0.95, pitch: 1, volume: 1, queueStrategy: 0 });
    return 'ok';
  }
  if (!('speechSynthesis' in window)) return 'no-voice';
  speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = tag; u.rate = 0.95; speechSynthesis.speak(u); return 'ok';
}
export async function stopSpeaking() { try { if (isNative) await TextToSpeech.stop(); else speechSynthesis.cancel(); } catch { /* idle */ } }
