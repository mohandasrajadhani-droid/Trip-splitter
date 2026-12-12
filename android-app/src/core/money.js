// Money helpers. All amounts are integers in the currency's minor unit
// (paise for INR, cents for USD, fils for KWD with 3 decimals, whole yen for JPY).
// No floating-point arithmetic is used for stored values.

const POW10 = n => 10n ** BigInt(n);

/** Parse a user-typed decimal string ("1,234.5", "₹ 99", "-3") into integer minor units.
 *  Returns null for invalid input or more decimals than the currency allows. */
export function toMinor(input, digits) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    input = input.toFixed(Math.min(digits + 2, 20)).replace(/0+$/, '').replace(/\.$/, '');
  }
  let s = String(input ?? '').trim().replace(/[\s,  ']/g, '').replace(/^[^\d.\-−+]+/, '');
  if (!s) return null;
  let neg = false;
  if (/^[-−]/.test(s)) { neg = true; s = s.slice(1); } else if (s[0] === '+') s = s.slice(1);
  if (!/^\d*(\.\d*)?$/.test(s) || s === '.') return null;
  let [i, f = ''] = s.split('.');
  if (f.length > digits) {
    // Allow trailing zeros beyond precision (e.g. "100.00" for JPY), reject real extra decimals.
    if (/[^0]/.test(f.slice(digits))) return null;
    f = f.slice(0, digits);
  }
  const v = BigInt(i || '0') * POW10(digits) + BigInt((f + '0'.repeat(digits)).slice(0, digits) || '0');
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(neg ? -v : v);
}

/** Minor units -> plain decimal string with exact digits, e.g. 150050 (2) -> "1500.50". */
export function minorToDecimal(minor, digits) {
  const neg = minor < 0, v = BigInt(Math.abs(minor));
  if (!digits) return (neg ? '-' : '') + v.toString();
  const p = POW10(digits), i = v / p, f = (v % p).toString().padStart(digits, '0');
  return (neg ? '-' : '') + i.toString() + '.' + f;
}

/** Group an integer string using the locale's grouping (falls back to Western 3-digit groups). */
function groupInt(intStr, locale) {
  try { return new Intl.NumberFormat(locale, { maximumFractionDigits: 0, useGrouping: true }).format(BigInt(intStr)); }
  catch { return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
}
function decimalSep(locale) {
  try { return new Intl.NumberFormat(locale).formatToParts(1.5).find(p => p.type === 'decimal')?.value || '.'; } catch { return '.'; }
}

/** Format minor units for display.
 *  cur: {code, symbol, digits}. opts.style: 'symbol_code' (default) | 'symbol' | 'code' | 'plain'.
 *  Examples: ₹1,500.00 INR · $150.00 USD · AED 500.00 · ¥10,000 JPY */
export function formatMoney(minor, cur, opts = {}) {
  const locale = opts.locale || 'en-IN';
  const style = opts.style || 'symbol_code';
  const digits = cur.digits ?? 2;
  const dec = minorToDecimal(Math.abs(minor || 0), digits);
  const [i, f] = dec.split('.');
  const num = groupInt(i, locale) + (f !== undefined ? decimalSep(locale) + f : '');
  const neg = (minor || 0) < 0 ? '−' : '';
  if (opts.trim && f !== undefined && /^0+$/.test(f)) return formatMoney(minor, cur, { ...opts, trim: false }).replace(new RegExp('\\' + decimalSep(locale) + '0+(?=\\D*$)'), '');
  const sym = cur.symbol || cur.code;
  const symIsCode = /^[A-Z]{2,4}$/.test(sym);
  if (style === 'plain') return neg + num;
  if (style === 'code' || symIsCode) return `${neg}${cur.code} ${num}`;
  if (style === 'symbol') return `${neg}${sym}${num}`;
  return `${neg}${sym}${num} ${cur.code}`;
}

/** Parse an exchange rate string into {int: BigInt, scale}. Rate must be > 0. */
export function parseRate(rate) {
  const s = String(rate ?? '').trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  if (f.length > 12) return null;
  const int = BigInt((i || '0') + f);
  if (int <= 0n) return null;
  return { int, scale: f.length, text: normaliseRate(s) };
}
export function normaliseRate(s) {
  let [i, f = ''] = String(s).split('.');
  i = (i || '0').replace(/^0+(?=\d)/, '');
  f = f.replace(/0+$/, '');
  return f ? `${i}.${f}` : i;
}

/** Round a BigInt fraction num/den half away from zero. */
function roundDiv(num, den) {
  const neg = (num < 0n) !== (den < 0n);
  const a = num < 0n ? -num : num, b = den < 0n ? -den : den;
  const q = (a * 2n + b) / (2n * b);
  return neg ? -q : q;
}

/** Convert an original-currency amount into the trip base currency.
 *  rate = base units per 1 original unit (e.g. 3.6725 AED per USD). */
export function convertMinor(origMinor, origDigits, rate, baseDigits) {
  const r = typeof rate === 'object' ? rate : parseRate(rate);
  if (!r) return null;
  const num = BigInt(origMinor) * r.int * POW10(baseDigits);
  const den = POW10(origDigits) * POW10(r.scale);
  return Number(roundDiv(num, den));
}

/** Parse a share-unit weight like "1", "0.5", "1.25" into an integer scaled by 10^4. */
export function parseUnits(u) {
  const s = String(u ?? '').trim();
  if (s === '') return null;
  if (!/^\d+(\.\d{1,4})?$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  return Number(BigInt(i) * 10000n + BigInt((f + '0000').slice(0, 4)));
}

/** Split totalMinor (>= 0) in proportion to integer weights using the largest-remainder method.
 *  The parts always add up exactly to the total. Ties go to the earlier position. */
export function allocate(totalMinor, weights) {
  const W = weights.reduce((a, w) => a + BigInt(w), 0n);
  if (W <= 0n) throw new Error('Total share units must be greater than zero');
  const T = BigInt(totalMinor);
  const base = weights.map(w => (T * BigInt(w)) / W);
  const rem = weights.map((w, i) => ({ i, r: (T * BigInt(w)) % W }));
  let left = T - base.reduce((a, b) => a + b, 0n);
  rem.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (let k = 0; left > 0n; k++, left--) base[rem[k % rem.length].i] += 1n;
  return base.map(Number);
}

export const sum = arr => arr.reduce((a, b) => a + b, 0);
