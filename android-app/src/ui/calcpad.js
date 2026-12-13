// On-screen calculator keypad for amount boxes (like Settle Up). Shows while the amount box is active.
import { S } from './ctx.js';
import { evalAmount, isExpression } from '../core/calc.js';

const KEYS = [['7', '8', '9', '÷'], ['4', '5', '6', '×'], ['1', '2', '3', '−'], ['.', '0', '⌫', '+'], ['C', '⌨', '=']];

/**
 * Attach a keypad under `input` (inside its .amount-box).
 * getDigits(): decimal places of the current currency.
 */
export function attachCalc(input, getDigits = () => 2) {
  const on = S.prefs.calcOff !== true;
  const box = input.closest('.amount-box') || input;
  const res = document.createElement('p'); res.className = 'calcres'; res.setAttribute('aria-live', 'polite');
  box.after(res);
  const fire = () => input.dispatchEvent(new Event('input', { bubbles: true }));
  const showRes = () => {
    const v = input.value;
    if (!isExpression(v)) { res.textContent = ''; return; }
    const r = evalAmount(v, getDigits());
    res.textContent = r == null ? 'Check the sum' : '= ' + r;
    res.classList.toggle('bad', r == null);
  };
  const finish = () => { if (isExpression(input.value)) { const r = evalAmount(input.value, getDigits()); if (r != null) { input.value = r; fire(); } } showRes(); };
  let pad = null;
  input.addEventListener('input', showRes);
  input.addEventListener('blur', () => setTimeout(() => { if (!pad || !pad.contains(document.activeElement)) finish(); }, 0));
  if (!on) return { finish };

  input.setAttribute('inputmode', 'none');
  pad = document.createElement('div'); pad.className = 'calcpad'; pad.hidden = true;
  pad.innerHTML = KEYS.map(r => r.map(k => `<button type="button" data-k="${k}" class="${'÷×−+'.includes(k) ? 'op' : k === '=' ? 'eq' : ''}" aria-label="${{ '⌫': 'Delete', 'C': 'Clear', '⌨': 'Phone keyboard', '=': 'Equals' }[k] || k}">${k}</button>`).join('')).join('');
  res.after(pad);
  const show = () => { if (input.getAttribute('inputmode') === 'none') pad.hidden = false; };
  input.addEventListener('focus', show);
  input.addEventListener('click', show);
  // Keep focus on the amount box while tapping keys.
  pad.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
  pad.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.k;
    let v = input.value, s = input.selectionStart ?? v.length, en = input.selectionEnd ?? v.length;
    if (document.activeElement !== input) { s = en = v.length; }
    if (k === 'C') { input.value = ''; fire(); input.focus(); return; }
    if (k === '=') { finish(); input.focus(); return; }
    if (k === '⌨') { finish(); pad.hidden = true; input.setAttribute('inputmode', 'decimal'); input.blur(); setTimeout(() => input.focus(), 50); return; }
    if (k === '⌫') {
      if (s === en && s > 0) s--;
      input.value = v.slice(0, s) + v.slice(en); input.setSelectionRange(s, s); fire(); input.focus(); return;
    }
    let ins = k;
    const before = v.slice(0, s);
    if ('÷×−+'.includes(k)) {
      if (!before && k !== '−') return;            // no leading ÷ × +
      if (/[÷×−+]$/.test(before)) { v = before.slice(0, -1) + v.slice(en); s--; en = s; } // replace the last operator
    }
    if (k === '.') { const seg = before.split(/[÷×−+]/).pop(); if (seg.includes('.')) return; if (!seg) ins = '0.'; }
    input.value = v.slice(0, s) + ins + v.slice(en);
    const c = s + ins.length; input.setSelectionRange(c, c); fire(); input.focus();
  });
  // Hide when another field takes focus.
  // Close only when another typing field takes focus (not for buttons or tick boxes, so taps never land on a moved screen).
  input.closest('.sheet')?.addEventListener('focusin', e => {
    const t = e.target;
    if (t === input || pad.contains(t)) return;
    const typing = t.matches('textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=button])');
    if (typing) { pad.hidden = true; finish(); }
  });
  return { finish };
}
