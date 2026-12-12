// Small UI toolkit: escaping, toasts, full-screen sheets, dialogs and a back-button stack.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const layer = () => document.getElementById('layer');

/** Stack of open overlays; the Android back button closes the top one. */
export const overlays = [];

let toastTimer;
export function toast(msg, ms = 2600) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}

/** Full-screen form sheet. body is HTML; actions are footer buttons. Returns a handle. */
export function sheet({ title, body, actions = [], onMount, onClose, wide }) {
  const el = document.createElement('section');
  el.className = 'sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', title);
  el.innerHTML = `<header class="bar"><button class="icon" data-close aria-label="Close">✕</button><h1>${esc(title)}</h1></header>
    <div class="body">${body}<p class="err" role="alert"></p></div>
    ${actions.length ? `<footer class="foot">${actions.map((a, i) => `<button type="button" class="btn ${a.cls || ''}" data-a="${i}">${esc(a.label)}</button>`).join('')}</footer>` : ''}`;
  layer().appendChild(el);
  const h = {
    el, closed: false,
    close() { if (h.closed) return; h.closed = true; el.remove(); const i = overlays.indexOf(h); if (i >= 0) overlays.splice(i, 1); onClose && onClose(); },
    err(msg) { const p = $('.err', el); p.textContent = msg || ''; if (msg) p.scrollIntoView({ block: 'center', behavior: 'smooth' }); },
    busy(on) { $$('.foot .btn', el).forEach(b => (b.disabled = on)); }
  };
  el.addEventListener('click', async e => {
    if (e.target.closest('[data-close]')) { h.close(); return; }
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = actions[+b.dataset.a]; h.err('');
    try { h.busy(true); await a.onClick(h); } catch (ex) { h.err(ex?.message || String(ex)); if (ex?.field) setTimeout(() => { ex.field.scrollIntoView({ block: 'center', behavior: 'smooth' }); ex.field.focus(); ex.field.classList.add('bad'); }, 30); } finally { if (!h.closed) h.busy(false); }
  });
  overlays.push(h);
  onMount && onMount(el, h);
  setTimeout(() => { const f = el.querySelector('[autofocus]'); if (f) f.focus(); }, 60);
  return h;
}

/** Yes/no dialog. Resolves true/false. */
export function confirmDlg(msg, { ok = 'Yes', cancel = 'Cancel', danger = false, title = 'Please confirm' } = {}) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'dlg';
    el.innerHTML = `<div role="alertdialog" aria-modal="true"><h2 style="margin-top:0">${esc(title)}</h2><p>${esc(msg).replace(/\n/g, '<br>')}</p>
      <div class="acts">${cancel ? `<button class="btn ghost" data-r="0">${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : 'pri'}" data-r="1">${esc(ok)}</button></div></div>`;
    const h = { close(v = false) { el.remove(); const i = overlays.indexOf(h); if (i >= 0) overlays.splice(i, 1); resolve(v); } };
    el.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) h.close(b.dataset.r === '1'); });
    layer().appendChild(el); overlays.push(h);
    setTimeout(() => el.querySelector('[data-r="1"]').focus(), 30);
  });
}
export const alertDlg = (msg, title = 'Note') => confirmDlg(msg, { ok: 'OK', cancel: '', title });

/** Close the top overlay. Returns true if something was closed. */
export function closeTop() { const h = overlays[overlays.length - 1]; if (!h) return false; h.close(); return true; }

export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
