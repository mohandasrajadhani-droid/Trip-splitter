import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenAmount, whoShouldPayText, memberText } from '../src/core/speech.js';

test('spoken text in English and Malayalam', () => {
  assert.equal(spokenAmount(49560, 'INR', 'en'), '495 rupees 60 paise');
  assert.equal(spokenAmount(60000, 'INR', 'en'), '600 rupees');
  assert.equal(spokenAmount(49560, 'INR', 'ml'), '495 രൂപ 60 പൈസ');
  assert.equal(spokenAmount(15050, 'USD', 'en'), '150.50 US Dollar');
  const ms = [{ name: 'Me', is_organiser: true, balance: 100 }, { name: 'Biju', balance: -49560 }, { name: 'Anil', balance: 60000 }, { name: 'Ravi', balance: -100 }];
  const en = whoShouldPayText('Goa', ms, { cash: 240000 }, 'INR', 'en');
  assert.equal(en, 'Goa. Biju should pay next, 495 rupees 60 paise. Ravi should pay 1 rupee. Anil gets back 600 rupees. Cash in hand: 2400 rupees.');
  const ml = whoShouldPayText('Goa', ms, { cash: 240000 }, 'INR', 'ml');
  assert.match(ml, /അടുത്തതായി പണം നൽകേണ്ടത് Biju, 495 രൂപ 60 പൈസ/);
  assert.match(whoShouldPayText('T', [{ name: 'A', balance: 0 }], { cash: 0 }, 'INR', 'en'), /Everyone is settled/);
  assert.equal(memberText({ name: 'Anil', balance: 60000 }, 'INR', 'ml'), 'Anil-ന് 600 രൂപ തിരികെ ലഭിക്കും.');
});
