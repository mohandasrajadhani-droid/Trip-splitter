// In-app help tips: one short card per screen (dismissable) and a fuller "?" help sheet.
import { S } from './ctx.js';
import { esc, sheet } from './ui.js';

export const TIPS = {
  home: {
    title: 'Home',
    short: 'The bubbles show who has to pay (red) and who gets money back (green). Tap a bubble to see that person’s full statement.',
    more: [
      'Tap a trip name in the chips above the bubbles to switch trips.',
      'Bubble size shows how big the balance is. Grey means fully settled.',
      'Use “Open trip” for all details, or “+ Expense” to add a bill quickly.',
      'Totals of trips in different currencies are kept separate.'
    ]
  },
  summary: {
    title: 'Trip summary',
    short: 'Cash in hand is the money the organiser is holding. “Reconciled” means every rupee is accounted for.',
    more: [
      'Balance = advances + money paid personally + payments made − share of expenses − refunds received.',
      'Green: the organiser owes this member. Red: this member owes the organiser.',
      'Fund by account shows how much is in Cash, UPI and Bank.',
      'Switch between Bubbles and List with the buttons above the chart.'
    ]
  },
  expenses: {
    title: 'Expenses',
    short: 'Tap “+ Expense” to add a bill. Tap any expense to edit it, add a receipt photo, or delete it.',
    more: [
      'Paid by “Common fund” means the organiser paid from the collected money.',
      'If a member paid with their own money, choose their name in “Paid by”; it is credited to them.',
      'Split: Equal shares it evenly; By units gives weights (0.5 for a child, 2 for a couple); Exact lets you type each person’s amount.',
      'Untick members who should not share an expense.',
      'Foreign currency: tap the currency button next to the amount, enter the rate and confirm it.',
      'Use the filters to see one category or one payer.'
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

/** Full help sheet. */
export function tipsSheet(key) {
  const t = TIPS[key] || TIPS.home;
  sheet({ title: 'Tips · ' + t.title, body: `${t.short ? `<p style="font-size:18px;margin-top:0">${esc(t.short)}</p>` : ''}<ul class="tipl">${t.more.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    <p class="hint">Tap ? at the top of any screen for its tips. You can bring back hidden tips in Settings.</p>` });
}
