import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMinor, minorToDecimal, formatMoney, convertMinor, allocate, parseUnits, parseRate } from '../src/core/money.js';
import { getCurrency, searchCurrencies, curOf, CURRENCIES } from '../src/core/currency.js';

test('parse amounts into exact minor units', () => {
  assert.equal(toMinor('1,234.56', 2), 123456);
  assert.equal(toMinor('0.1', 2) + toMinor('0.2', 2), 30);
  assert.equal(toMinor('₹ 99', 2), 9900);
  assert.equal(toMinor('10000', 0), 10000);
  assert.equal(toMinor('100.00', 0), 100);
  assert.equal(toMinor('100.5', 0), null, 'JPY has no decimals');
  assert.equal(toMinor('1.234', 3), 1234);
  assert.equal(toMinor('1.2345', 3), null);
  assert.equal(toMinor('abc', 2), null);
  assert.equal(toMinor(1234.5, 2), 123450);
  assert.equal(toMinor(0.1 + 0.2, 2), 30);
});

test('format money in all currency styles', () => {
  assert.equal(formatMoney(150000, curOf('INR')), '₹1,500.00 INR');
  assert.equal(formatMoney(15000, curOf('USD'), { locale: 'en-US' }), '$150.00 USD');
  assert.equal(formatMoney(25000, curOf('EUR'), { locale: 'en-US' }), '€250.00 EUR');
  assert.equal(formatMoney(50000, curOf('AED'), { locale: 'en-US' }), 'AED 500.00');
  assert.equal(formatMoney(10000, curOf('JPY'), { locale: 'en-US' }), '¥10,000 JPY');
  assert.equal(formatMoney(1234, curOf('KWD'), { locale: 'en-US' }), 'KWD 1.234');
  assert.equal(formatMoney(12345678, curOf('INR')), '₹1,23,456.78 INR', 'Indian grouping');
  assert.equal(formatMoney(-500, curOf('INR'), { style: 'symbol' }), '−₹5.00');
  assert.equal(minorToDecimal(5, 3), '0.005');
});

test('currency metadata is complete and searchable offline', () => {
  assert.ok(CURRENCIES.length >= 150);
  for (const c of ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'THB', 'MYR', 'SGD', 'CHF', 'JPY', 'CNY', 'AUD', 'CAD']) assert.ok(getCurrency(c), c);
  assert.equal(getCurrency('JPY').digits, 0);
  assert.equal(getCurrency('KWD').digits, 3);
  assert.equal(searchCurrencies('thai')[0].code, 'THB');
  assert.equal(searchCurrencies('aed')[0].code, 'AED');
  assert.equal(searchCurrencies('united arab')[0].code, 'AED');
  assert.equal(searchCurrencies('rupee')[0].code, 'INR');
});

test('convert foreign amounts with exact rounding', () => {
  assert.equal(convertMinor(10000, 2, '3.6725', 2), 36725, 'USD 100 at 3.6725 = AED 367.25');
  assert.equal(convertMinor(10000, 0, '0.5612', 2), 561200, 'JPY 10,000 at 0.5612 INR = ₹5,612.00');
  assert.equal(convertMinor(1000, 2, '161.73', 0), 1617, 'USD 10 to JPY 1617.3 -> 1617');
  assert.equal(convertMinor(1500, 3, '271.35', 2), 40703, 'KWD 1.500 to INR 407.025 -> 407.03 (half up)');
  assert.equal(parseRate('0'), null);
  assert.equal(parseRate('3.672500').text, '3.6725');
});

test('allocation always adds up exactly', () => {
  assert.deepEqual(allocate(10000, [1, 1, 1]), [3334, 3333, 3333]);
  assert.deepEqual(allocate(100, [1, 1, 1, 1, 1, 1, 1]), [15, 15, 14, 14, 14, 14, 14]);
  const w = [parseUnits('1'), parseUnits('0.5'), parseUnits('1.5')];
  assert.deepEqual(allocate(1000, w), [333, 167, 500]);
  for (let n = 1; n <= 100; n++) { const parts = allocate(123457, Array(n).fill(1)); assert.equal(parts.reduce((a, b) => a + b), 123457); assert.ok(Math.max(...parts) - Math.min(...parts) <= 1); }
  assert.throws(() => allocate(100, [0, 0]));
});
