// Builds src/data/currencies.json from the maintained ISO 4217 dataset (npm "currency-codes")
// plus symbols from the JavaScript Intl API. Run: npm run gen:currencies
import cc from 'currency-codes';
import { writeFileSync } from 'node:fs';
const sym = (code, display) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: display }).formatToParts(1).find(p => p.type === 'currency').value; } catch { return code; } };
const list = cc.data
  .filter(c => Number.isInteger(c.digits) && !['XTS', 'XXX'].includes(c.code))
  .map(c => ({ code: c.code, num: c.number, name: c.currency, digits: c.digits, symbol: sym(c.code, 'narrowSymbol'), countries: c.countries }))
  .sort((a, b) => a.code.localeCompare(b.code));
writeFileSync(new URL('../src/data/currencies.json', import.meta.url), JSON.stringify({ source: 'ISO 4217 via npm currency-codes ' + JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../node_modules/currency-codes/package.json', import.meta.url))).version + ', symbols from Intl', generated: new Date().toISOString().slice(0, 10), currencies: list }));
console.log(list.length, 'currencies');
