// People importers carried over unchanged in behaviour from the earlier app:
// VCF contact files, WhatsApp "Export chat" files (.txt or .zip), and pasted lists.
import { unzipSync, strFromU8 } from 'fflate';
import { normPhone } from '../db/store.js';

export const clean = s => String(s || '').replace(/[‎‏‪-‮⁦-⁩﻿~]/g, '').replace(/\s+/g, ' ').trim();
const telLab = k => /CELL|MOBILE/i.test(k) ? 'Mobile' : /WORK/i.test(k) ? 'Work' : /HOME/i.test(k) ? 'Home' : /MAIN/i.test(k) ? 'Main' : '';
function uniqPh(L) { const seen = new Set(), out = []; L.forEach(p => { const k = normPhone(p.num); if (k && !seen.has(k)) { seen.add(k); out.push({ num: clean(p.num), lab: p.lab }); } }); return out; }

/** VCF (vCard) file -> [{name, phone, phones:[{num,lab}]}] */
export function parseVcf(txt) {
  const out = []; txt = txt.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  txt.split(/BEGIN:VCARD/i).slice(1).forEach(card => {
    let name = '', n = ''; const tels = [];
    card.split(/\r?\n/).forEach(l => {
      l = l.replace(/^item\d+\./i, ''); const i = l.indexOf(':'); if (i < 0) return;
      const k = l.slice(0, i).toUpperCase(), v = l.slice(i + 1).trim();
      if (k.startsWith('FN')) name = v.replace(/\\,/g, ',');
      else if (k === 'N' || k.startsWith('N;')) n = v.split(';').slice(0, 2).reverse().join(' ').trim();
      else if (/(^|\.)TEL/.test(k)) tels.push({ num: v.replace(/^tel:/i, ''), lab: telLab(k) });
    });
    name = name || n; const phones = uniqPh(tels); if (name) out.push({ name, phone: phones[0]?.num || '', phones });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const isPh = s => /^\+?[\d\s()-]{8,}$/.test(s);
function person(raw) {
  const s = clean(raw).replace(/^[@"']+|["'.]+$/g, ''); if (!s || /^you$/i.test(s)) return null;
  if (isPh(s)) return { name: s, phone: normPhone(s) };
  const m = s.match(/(\+?\d[\d\s()-]{8,}\d)/);
  if (m) { const name = clean(s.replace(m[1], '').replace(/[-–,:()]+$/, '').replace(/^[-–,:()]+/, '')); return { name: name || clean(m[1]), phone: normPhone(m[1]) }; }
  return { name: s, phone: '' };
}
const splitNames = s => clean(s).split(/,\s*|\s+and\s+|\s+&\s+/i).map(person).filter(Boolean);

/** WhatsApp exported chat text -> people (senders, added, joined; "left" ones marked). null if not a chat. */
export function parseChat(txt) {
  const head = /^\[?\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4},?\s+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\s*(?:[ap]\.?\s?m\.?)?\]?\s*(?:[-–]\s*)?(.*)$/i;
  const map = new Map(), add = (p, left) => { if (!p) return; const k = p.phone || p.name.toLowerCase(); const o = map.get(k); if (o) { if (left !== undefined) o.left = left; } else map.set(k, { ...p, left: !!left }); };
  let hits = 0;
  txt.split(/\r?\n/).forEach(line => {
    const m = clean(line).match(head); if (!m) return; hits++; const rest = m[1];
    const msg = rest.match(/^([^:]{1,60}?):\s/);
    if (msg && !/\b(changed|added|removed|created|deleted|turned|joined|left|pinned|settings)\b/i.test(msg[1])) { add(person(msg[1])); return; }
    let x;
    if ((x = rest.match(/^(.+?) added (.+)$/i))) { add(person(x[1])); splitNames(x[2]).forEach(p => add(p, false)); return; }
    if ((x = rest.match(/^(.+?) joined using/i))) { add(person(x[1]), false); return; }
    if ((x = rest.match(/^(.+?) removed (.+)$/i))) { splitNames(x[2]).forEach(p => add(p, true)); return; }
    if ((x = rest.match(/^(.+?) left$/i))) { add(person(x[1]), true); return; }
    if ((x = rest.match(/^(.+?) created (?:group|this group)/i))) add(person(x[1]));
  });
  return hits ? [...map.values()].sort((a, b) => a.left - b.left || a.name.localeCompare(b.name)) : null;
}

/** "Anil 9847012345, Biju" -> people */
export function parseList(txt) { const map = new Map(); txt.split(/[\n,;]+/).map(person).filter(Boolean).forEach(p => map.set(p.phone || p.name.toLowerCase(), p)); return [...map.values()]; }

/** Read a WhatsApp export (.txt or .zip) into chat text. */
export function chatTextFromBytes(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = unzipSync(bytes, { filter: f => /\.txt$/i.test(f.name) });
    const k = Object.keys(files)[0]; if (!k) throw new Error('No chat text inside the zip file.');
    return strFromU8(files[k]);
  }
  return new TextDecoder().decode(bytes);
}

/** Text from any source -> people list. */
export function peopleFromText(txt) { return parseChat(txt) || parseList(txt); }
