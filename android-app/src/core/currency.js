// Bundled ISO 4217 currency metadata. Works fully offline.
import data from '../data/currencies.json' with { type: 'json' };

export const CURRENCY_SOURCE = data.source;
export const CURRENCIES = data.currencies;
const BY_CODE = new Map(CURRENCIES.map(c => [c.code, c]));

export const POPULAR = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'THB', 'MYR', 'SGD', 'CHF', 'JPY', 'CNY', 'AUD', 'CAD'];

export function getCurrency(code) {
  return BY_CODE.get(String(code || '').toUpperCase()) || null;
}

/** Search by code, name, symbol or country. Popular currencies first when the query is empty. */
export function searchCurrencies(q, limit = 60) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return [...POPULAR.map(getCurrency), ...CURRENCIES.filter(c => !POPULAR.includes(c.code))].slice(0, limit);
  const scored = [];
  for (const c of CURRENCIES) {
    let s = 0;
    if (c.code.toLowerCase() === q) s = 100;
    else if (c.code.toLowerCase().startsWith(q)) s = 80;
    else if (c.name.toLowerCase().startsWith(q)) s = 70;
    else if (c.countries.some(n => n.toLowerCase().startsWith(q))) s = 60;
    else if (c.name.toLowerCase().includes(q)) s = 40;
    else if (c.countries.some(n => n.toLowerCase().includes(q))) s = 30;
    else if (c.symbol && c.symbol.toLowerCase() === q) s = 20;
    if (s) scored.push([s + (POPULAR.includes(c.code) ? 5 : 0), c]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].code.localeCompare(b[1].code)).slice(0, limit).map(x => x[1]);
}

/** Currency descriptor used by formatMoney. */
export const curOf = code => { const c = getCurrency(code); return c ? { code: c.code, symbol: c.symbol, digits: c.digits } : { code, symbol: code, digits: 2 }; };
