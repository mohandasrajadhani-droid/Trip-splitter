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

const WEB_DB_KEY = 'ts.webdb';

/** Open the database: native SQLite on Android, sql.js (saved in localStorage) in the browser preview. */
export async function openDriver() {
  if (isNative) return nativeDriver({ CapacitorSQLite, SQLiteConnection });
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([import('sql.js/dist/sql-wasm.js'), import('sql.js/dist/sql-wasm.wasm?url')]);
  let bytes = null;
  try { const b64 = localStorage.getItem(WEB_DB_KEY); if (b64) bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); } catch { /* fresh */ }
  return sqljsDriver({
    initSqlJs, bytes, locateFile: () => wasmUrl,
    onChange: data => { try { let s = ''; for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000)); localStorage.setItem(WEB_DB_KEY, btoa(s)); } catch { /* quota */ } }
  });
}

// ---------- sharing and exports ----------
export async function shareText(title, text) {
  if (isNative) { await Share.share({ title, text, dialogTitle: title }); return 'shared'; }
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
  const blob = new Blob([data], { type: mime }), a = document.createElement('a');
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
  const f = await pickFile('image/*'); if (!f) return null;
  const name = `r-${Date.now().toString(36)}.jpg`;
  webReceipts.set(name, URL.createObjectURL(f));
  return { file_name: name, mime: f.type || 'image/jpeg', size_bytes: f.size };
}
const webReceipts = new Map();
export async function receiptSrc(fileName) {
  if (isNative) { const u = await Filesystem.getUri({ path: `${RECEIPT_DIR}/${fileName}`, directory: Directory.Data }); return Capacitor.convertFileSrc(u.uri); }
  return webReceipts.get(fileName) || '';
}
export async function deleteReceiptFiles(names) {
  if (!isNative) return;
  for (const n of names || []) { try { await Filesystem.deleteFile({ path: `${RECEIPT_DIR}/${n}`, directory: Directory.Data }); } catch { /* already gone */ } }
}
export async function shareReceipt(fileName) {
  if (!isNative) return;
  const u = await Filesystem.getUri({ path: `${RECEIPT_DIR}/${fileName}`, directory: Directory.Data });
  await Share.share({ files: [u.uri], dialogTitle: 'Receipt' });
}

// ---------- files from the device ----------
/** Let the user pick a file through the system picker. Resolves to a File or null. */
export function pickFile(accept) {
  return new Promise(resolve => {
    const i = document.createElement('input'); i.type = 'file';
    // Android WebViews often grey out files for extension filters like ".json", so only image filters are passed on.
    if (accept && (!isNative || /^image\//.test(accept))) i.accept = accept; i.style.display = 'none';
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
  if (!isNative) return { version: 'web preview', build: '' };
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
  else webPhotos.set(name, `data:image/${ext === 'png' ? 'png' : 'jpeg'};base64,${b64}`);
  return name;
}
/** Take or choose a member photo (square-ish, small). Returns file name or null. */
export async function captureMemberPhoto(fromCamera) {
  if (isNative) {
    let p;
    try { p = await Camera.getPhoto({ source: fromCamera ? CameraSource.Camera : CameraSource.Photos, resultType: CameraResultType.Base64, quality: 75, width: 400, height: 400, correctOrientation: true, saveToGallery: false }); }
    catch (e) { if (/cancel/i.test(e?.message || '')) return null; throw e; }
    return savePhotoBase64(p.base64String, (p.format || 'jpeg') === 'png' ? 'png' : 'jpg');
  }
  const f = await pickFile('image/*'); if (!f) return null;
  const name = newPhotoName('jpg'); webPhotos.set(name, URL.createObjectURL(f)); return name;
}
export async function deletePhotoFiles(names) {
  if (!isNative) return;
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
