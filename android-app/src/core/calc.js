// Amount calculator: evaluates "120+350", "1,500 × 3", "900 ÷ 4 − 25" exactly (BigInt fractions, no eval).
// Result is rounded half away from zero to the currency's decimal places.

const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a || 1n; };
const fr = (n, d = 1n) => { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; };
const add = (a, b) => fr(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => fr(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a, b) => fr(a.n * b.n, a.d * b.d);
const div = (a, b) => { if (b.n === 0n) throw new Error('÷0'); return fr(a.n * b.d, a.d * b.n); };

/** Normalise the symbols people type or the keypad inserts. */
export function normalizeExpr(s) {
  return String(s ?? '').replace(/[×xX]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/[,\s₹]/g, '');
}

/** True when the text holds an operator after the first character (so it is a sum, not a plain number). */
export function isExpression(s) { return /[-+*/]/.test(normalizeExpr(s).slice(1)); }

function tokens(s) {
  const out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if ('+-*/'.includes(c)) { out.push(c); i++; continue; }
    const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (!m) throw new Error('bad');
    const [w, f = ''] = m[0].split('.');
    out.push(fr(BigInt((w || '0') + f), 10n ** BigInt(f.length)));
    i += m[0].length;
  }
  return out;
}

/** Evaluate to an exact fraction {n,d}, or null if the text is not a valid sum. A trailing operator is ignored. */
export function evalFraction(text) {
  let s = normalizeExpr(text);
  while (/[-+*/]$/.test(s)) s = s.slice(0, -1);
  if (!s) return null;
  try {
    const t = tokens(s); let p = 0;
    const atom = () => {
      const k = t[p++];
      if (k === '-') return mul(fr(-1n), atom());
      if (k === '+') return atom();
      if (k && typeof k === 'object') return k;
      throw new Error('bad');
    };
    const term = () => { let v = atom(); while (t[p] === '*' || t[p] === '/') { const o = t[p++], r = atom(); v = o === '*' ? mul(v, r) : div(v, r); } return v; };
    let v = term();
    while (t[p] === '+' || t[p] === '-') { const o = t[p++], r = term(); v = o === '+' ? add(v, r) : sub(v, r); }
    if (p !== t.length) return null;
    return v;
  } catch { return null; }
}

/** Evaluate and round to `digits` decimals; returns a plain decimal string ("470.00") or null. */
export function evalAmount(text, digits = 2) {
  const v = evalFraction(text); if (!v) return null;
  const scale = 10n ** BigInt(digits), num = v.n * scale, neg = num < 0n, a = neg ? -num : num;
  let q = a / v.d; if ((a % v.d) * 2n >= v.d) q += 1n;
  const sign = neg && q ? '-' : '', s = q.toString().padStart(digits + 1, '0');
  return sign + (digits ? s.slice(0, -digits) + '.' + s.slice(-digits) : s);
}

/** Text for the money parser: the sum's result, or the text unchanged when it is not a valid sum. */
export const amountText = (text, digits = 2) => (isExpression(text) ? evalAmount(text, digits) ?? text : String(text ?? ''));
