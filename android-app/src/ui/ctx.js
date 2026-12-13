// Shared app state used by screens and forms.
import { formatMoney } from '../core/money.js';
import { curOf } from '../core/currency.js';

export const S = {
  store: null, view: 'start', tripId: null, tab: 'summary', prefs: { style: 'symbol_code', locale: 'en-IN' },
  filters: { cat: '', payer: '', q: '' }, refresh: async () => {}
};
export const money = (v, code, style, trim) => formatMoney(v, curOf(code), { style: style || S.prefs.style, locale: S.prefs.locale, trim });
export { dmy } from '../core/reports.js';
