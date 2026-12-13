// In-app help tips: one short card per screen (dismissable) and a fuller "?" help sheet.
import { S } from './ctx.js';
import { esc, sheet } from './ui.js';

export const TIPS = {
  home: {
    title: 'Home',
    short: 'Balances show who owes you, who you owe and who is settled, with the exact amount. Tap “Settle up” to record a payment, or tap a name to see that person’s full statement.',
    more: [
      'Tap a trip name in the chips above the balances to switch trips.',
      'Prefer a picture? Tap “Bubbles” for the bubble chart; bubble size shows how big the balance is. Tap “List” to go back.',
      'Use “Open trip” for all details, or “+ Expense” to add a bill quickly.',
      'Totals of trips in different currencies are kept separate.'
    ]
  },
  summary: {
    title: 'Trip summary',
    short: 'Cash in hand is the money the organiser is holding. “Reconciled” means every rupee is accounted for.',
    more: [
      'Balance = advances + money paid personally + payments made − share of expenses − refunds received.',
      'A green + amount: the organiser owes this member. A pink − amount: this member owes the organiser.',
      'Tap ⋮ at the top to add a cover photo for the trip, edit the trip, or hear who should pay.',
      'Use the bar at the bottom to move between Home, Expenses, Members, Settle and Reports.',
      'The strip under the four totals shows how much is in Cash, UPI and Bank. Tap “Reconciled” for the check.',
      'Switch between List and Bubbles with the buttons above the balances.'
    ]
  },
  expenses: {
    title: 'Expenses',
    short: 'Tap the pink + button to add a bill. Use the Expenses / Advances switch at the top to see advances. Tap any expense to edit it, add a receipt photo, or delete it.',
    more: [
      'Paid by “Common fund” means the organiser paid from the collected money.',
      'If a member paid with their own money, choose their name in “Paid by”; it is credited to them.',
      'Split method: Equal shares it evenly; Custom lets you type each person’s amount; Percentage must add up to 100%; Shares gives weights (0.5 for a child, 2 for a couple). The total line turns green when the split matches the bill, and Save checks it.',
      'Untick members who should not share an expense.',
      'Foreign currency: tap the currency button next to the amount, enter the rate and confirm it.',
      'Use the filters to see one category or one payer.',
      'Repeating costs (driver bata, rent) can be added once and repeated automatically — see “Automate recurring expenses”.'
    ]
  },
  advances: {
    title: 'Advances',
    short: 'Record money members give to the organiser before or during the trip. Tick “Select all” when everyone paid the same amount.',
    more: [
      'Choose Cash, UPI or Bank so the fund balances stay correct.',
      'Add a reference (UPI transaction ID) to find payments later.',
      'Top-ups are simply another advance for that member.'
    ]
  },
  members: {
    title: 'Members',
    short: 'Add people one by one, from your contacts, from a WhatsApp group export, a contacts file (.vcf) or by pasting names.',
    more: [
      'WhatsApp group: open the group → ⋮ → More → Export chat → Without media, save it, then choose it here.',
      'If a contact has two numbers, you can choose which one to keep.',
      'The organiser holds the common fund. Change it by editing a member.',
      'A member with entries cannot be removed until those entries are changed.'
    ]
  },
  settle: {
    title: 'Settle',
    short: 'When a member pays you or you refund them, record it here. Part payments are fine; record each one.',
    more: [
      '“Record payment” is money from the member to the organiser; “Record refund” is money back to the member.',
      'A wrong entry is not deleted: tap “Reverse” and a correcting entry is added, so the history stays complete.',
      'Use “Reminder” to send a polite payment request through WhatsApp or any app.',
      '“Share final settlement” sends everyone’s position at the end of the trip.'
    ]
  },
  reports: {
    title: 'Reports',
    short: 'Open any report, then share it as PDF or CSV (CSV opens in Excel).',
    more: [
      '“PDF: all reports” makes one file with every report.',
      'Member statement shows every entry for one person with a running balance.',
      'Fund reconciliation proves the cash in hand against all entries.',
      'Exchange rates you have used are listed at the bottom.'
    ]
  },
  settings: {
    title: 'Backup & settings',
    short: 'Choose a backup folder (e.g. Download or Google Drive) so your trips are safe even if the phone or app is reset.',
    more: [
      '“Back up now” makes a ZIP with all trips and receipt photos.',
      'Daily automatic backup runs at the time you choose and keeps the last few copies.',
      '“Restore from file” accepts a backup ZIP, or a JSON/HTML file from the old app.',
      'Take a backup before installing a new version of the app.'
    ]
  },
  recurring: {
    title: 'Automate recurring expenses',
    short: 'If an expense repeats (driver bata every day, room rent per night, monthly rent), add it once and tick “Repeat this expense automatically” at the bottom of the expense screen. Copies are added on each date with the same amount, payer and split when you open the app.',
    more: ['You can turn any saved expense into a repeating one by opening it and using the Repeat section.', 'See or stop repeating expenses from the Expenses tab → 🔁 Recurring expenses.', 'Stopping keeps the expenses already added. Completed or archived trips do not get new copies.']
  },
  widget: {
    title: 'Add simple expenses quickly with the widget',
    short: 'In a hurry? Long-press your home screen → Widgets → Trip Splitter. The widget shows who should pay next and has a big “+ Add expense” button: enter only the amount, what it was for and who paid; it is shared equally by everyone.',
    more: ['You can also long-press the Trip Splitter app icon and choose “Add expense”.', 'The widget follows the trip you opened last.', 'Use “More options” on the quick screen for unequal splits, another currency or a receipt.']
  },
  photos: {
    title: 'Add member photos for a nicer group',
    short: 'Without a photo, a member shows coloured initials. Open a member (Members tab) and tap Take photo or Choose photo; the photo then appears in the bubbles, the expense list and statements.',
    more: ['When you add someone with “Pick from phone contacts”, their contact photo is copied too if your phone allows it.', 'WhatsApp profile pictures cannot be read by other apps; save the picture to your gallery and use Choose photo.', 'Photos are included in backups.']
  },
  archive: {
    title: 'Trip settled? Archive it',
    short: 'When everyone is settled, open the trip → ✎ Edit trip → Status → Archived. Archived trips are hidden from the home screen so it stays tidy; tap “Show archived trips” to see them again.',
    more: ['Archived trips keep all their data, reports and statements.', 'Use “Completed” for a finished trip you still want on the home screen.', 'Recurring expenses stop adding to completed or archived trips.']
  },
  voice: {
    title: 'Hear who should pay',
    short: 'Tap 🔊 under the balances (or “Who should pay?” on the Settle tab) and the phone reads out who pays next, who gets money back and the cash in hand. Works offline.',
    more: ['Choose English or Malayalam in Settings → Display → Spoken language.', 'Malayalam needs the Malayalam voice installed in the phone’s Text-to-speech settings; the app tells you if it is missing.', 'In a member’s statement, 🔊 reads just that person’s balance.']
  },
  payersIncome: {
    title: 'Several payers, income and default shares',
    short: 'If two people paid one bill, choose Paid by → “Several people…” and type each amount. Money coming back (deposit returned, cashback) is entered as Income at the top of the expense screen; it is credited to the members who share it.',
    more: ['Give a member a default share in Members (2 for a couple, 3 for a family, 0.5 for a child). New expenses then split by “Shares” automatically.', 'The Reports tab shows statistics: spending per day, by category and each member’s share.']
  },
  currency: {
    title: 'Spend in another currency',
    short: 'Each trip has one main currency. For a bill in another currency, tap the currency button next to the amount, type the exchange rate and confirm it. The original amount and rate are kept; balances use the trip currency.',
    more: ['Rates you use are saved and offered again next time.', 'The trip currency can only be changed before any money is entered.']
  },
  backupSafety: {
    title: 'Keep your trips safe',
    short: 'Everything is stored only on this phone. Choose a backup folder in Settings so the daily backup is saved somewhere that survives an uninstall or a phone change.',
    more: ['Take a manual backup before installing a new version.', 'Restoring always makes a safety copy of the current data first.']
  },
  expenseForm: {
    title: 'Adding an expense',
    short: '',
    more: [
      'Type the amount first; the big box accepts decimals.',
      'Pick a category so reports can show where the money went; add details in Description.',
      'Paid by: Common fund (organiser’s cash) or the member who paid personally.',
      'Check the share shown next to each name before saving.',
      'Add a receipt with “Take photo” or “Choose photo”.'
    ]
  }
};

export const screenKey = () => (S.view === 'trip' ? S.tab : S.view);

/** Small dismissable tip card for the current screen ('' if hidden). */
export function tipCard(key) {
  const t = TIPS[key];
  if (!t?.short || S.prefs.tipsOff || (S.prefs.tipsSeen || []).includes(key)) return '';
  return `<div class="tip" role="note"><span class="tipi" aria-hidden="true">💡</span><div class="grow"><b>Tip</b> ${esc(t.short)}
    <div class="tipb"><button class="btn ghost" data-tipmore="${key}">More tips</button><button class="btn ghost" data-tipok="${key}">Got it</button></div></div></div>`;
}

/** Full help page: every topic as a heading that expands; the current screen's topic is open. */
export function tipsSheet(key) {
  const order = [key, ...Object.keys(TIPS).filter(k => k !== key)].filter(k => TIPS[k]);
  sheet({ title: 'Tips', body: order.map(k => { const t = TIPS[k];
    return `<details class="tipd"${k === key ? ' open' : ''}><summary>${esc(t.title)}</summary>
      ${t.short ? `<p>${esc(t.short)}</p>` : ''}${t.more.length ? `<ul class="tipl">${t.more.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</details>`; }).join('')
    + '<p class="hint" style="margin-top:14px">Hidden tip cards can be shown again in Settings → Display.</p>' });
}
