import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { parseVcf, parseChat, parseList, chatTextFromBytes } from '../src/core/importers.js';

test('VCF with several numbers per contact', () => {
  const v = 'BEGIN:VCARD\nVERSION:3.0\nFN:Suresh K\nTEL;TYPE=CELL:+91 98470 12345\nTEL;TYPE=WORK:0497 2345678\nitem1.TEL;TYPE=CELL:98470 12345\nEND:VCARD\nBEGIN:VCARD\nN:Nair;Lekha;;;\nTEL:09895011111\nEND:VCARD\n';
  const L = parseVcf(v);
  assert.equal(L.length, 2); assert.equal(L[0].name, 'Lekha Nair');
  assert.equal(L[1].phones.length, 2, 'duplicate number in another format removed'); assert.equal(L[1].phones[1].lab, 'Work');
});

test('WhatsApp export: Android .txt and iPhone .zip', () => {
  const a = '08/12/26, 7:31 pm - Anil created group "Trip"\n08/12/26, 7:31 pm - Anil added You, Biju and +91 98950 22222\n08/12/26, 7:32 pm - Anil: Hi all\n08/12/26, 7:34 pm - +91 94470 33333 joined using this group\'s invite link\n08/12/26, 7:35 pm - You changed the group description to: x: y\n08/12/26, 7:40 pm - Ravi left\n';
  const p = parseChat(a);
  assert.deepEqual(p.map(x => x.name).sort(), ['+91 94470 33333', '+91 98950 22222', 'Anil', 'Biju', 'Ravi'].sort());
  assert.ok(p.find(x => x.name === 'Ravi').left);
  const zip = zipSync({ '_chat.txt': strToU8('[08/12/26, 7:32:10 PM] Anil: Hi\n‎[08/12/26, 7:33:00 PM] Lekha Nair: hello\n') });
  assert.deepEqual(parseChat(chatTextFromBytes(zip)).map(x => x.name), ['Anil', 'Lekha Nair']);
  assert.equal(parseChat('just a list'), null);
  assert.deepEqual(parseList('Kiran 9847000001, Manu\n+91 98470 00002').map(x => x.phone), ['9847000001', '', '9847000002']);
});
