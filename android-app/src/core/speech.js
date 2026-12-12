// Text spoken by "Who should pay?" in English or Malayalam. Pure functions (tested).
import { minorToDecimal } from './money.js';
import { getCurrency } from './currency.js';

/** Amount in words-friendly form: "495 rupees 60 paise" / "495 രൂപ 60 പൈസ" / "150.50 US Dollar". */
export function spokenAmount(minor, code, lang) {
  const c = getCurrency(code) || { code, name: code, digits: 2 }, v = Math.abs(minor);
  const dec = minorToDecimal(v, c.digits), [i, f = ''] = dec.split('.');
  const intNum = Number(i).toLocaleString(lang === 'ml' ? 'en-IN' : 'en-IN').replace(/,/g, ' ');
  if (code === 'INR') {
    if (lang === 'ml') return `${Number(i)} രൂപ${f && +f ? ` ${+f} പൈസ` : ''}`;
    return `${Number(i)} rupee${Number(i) === 1 ? '' : 's'}${f && +f ? ` ${+f} paise` : ''}`;
  }
  const amt = f && +f ? `${Number(i)}.${f}` : `${Number(i)}`;
  return `${amt} ${c.name}`.replace(intNum, intNum);
}

/** Who should pay, who gets money back, and cash in hand. */
export function whoShouldPayText(tripName, members, totals, code, lang = 'en', max = 6) {
  const owe = members.filter(m => !m.is_organiser && m.balance < 0).sort((a, b) => a.balance - b.balance);
  const back = members.filter(m => !m.is_organiser && m.balance > 0).sort((a, b) => b.balance - a.balance);
  const A = v => spokenAmount(v, code, lang), out = [tripName + '.'];
  if (lang === 'ml') {
    if (!owe.length && !back.length) out.push('എല്ലാവരുടെയും കണക്ക് തീർന്നു.');
    if (owe.length) out.push(`അടുത്തതായി പണം നൽകേണ്ടത് ${owe[0].name}, ${A(-owe[0].balance)}.`);
    owe.slice(1, max).forEach(m => out.push(`${m.name} ${A(-m.balance)} നൽകാനുണ്ട്.`));
    if (owe.length > max) out.push(`കൂടാതെ ${owe.length - max} പേർ കൂടി നൽകാനുണ്ട്.`);
    back.slice(0, max).forEach(m => out.push(`${m.name}-ന് ${A(m.balance)} തിരികെ ലഭിക്കും.`));
    if (back.length > max) out.push(`കൂടാതെ ${back.length - max} പേർക്ക് തിരികെ ലഭിക്കാനുണ്ട്.`);
    out.push(`കൈയിലുള്ള പണം ${A(totals.cash)}.`);
  } else {
    if (!owe.length && !back.length) out.push('Everyone is settled.');
    if (owe.length) out.push(`${owe[0].name} should pay next, ${A(-owe[0].balance)}.`);
    owe.slice(1, max).forEach(m => out.push(`${m.name} should pay ${A(-m.balance)}.`));
    if (owe.length > max) out.push(`And ${owe.length - max} more should pay.`);
    back.slice(0, max).forEach(m => out.push(`${m.name} gets back ${A(m.balance)}.`));
    if (back.length > max) out.push(`And ${back.length - max} more get money back.`);
    out.push(`Cash in hand: ${A(totals.cash)}.`);
  }
  return out.join(' ');
}

/** One member's position. */
export function memberText(m, code, lang = 'en') {
  const A = v => spokenAmount(v, code, lang);
  if (lang === 'ml') return m.balance < 0 ? `${m.name} ${A(-m.balance)} നൽകാനുണ്ട്.` : m.balance > 0 ? `${m.name}-ന് ${A(m.balance)} തിരികെ ലഭിക്കും.` : `${m.name}-ന്റെ കണക്ക് തീർന്നു.`;
  return m.balance < 0 ? `${m.name} should pay ${A(-m.balance)}.` : m.balance > 0 ? `${m.name} gets back ${A(m.balance)}.` : `${m.name} is fully settled.`;
}
