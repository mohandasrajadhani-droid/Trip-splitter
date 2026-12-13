// Trip Splitter — app shell, screens and navigation.
import { S, money, dmy } from './ui/ctx.js';
import { esc, $, $$, toast, confirmDlg, alertDlg, closeTop, overlays, sheet } from './ui/ui.js';
import { openDriver, isNative, App, shareText, shareFile, appVersion, canPickContact, TripNative, updateWidget, initPhotos, photoUrl, speak, captureMemberPhoto, deletePhotoFiles } from './platform/platform.js';
import { icon } from './ui/icons.js';
import { whoShouldPayText, memberText } from './core/speech.js';
import { Store } from './db/store.js';
import { SCHEMA_VERSION } from './db/schema.js';
import { CURRENCY_SOURCE, getCurrency, CURRENCIES, curOf } from './core/currency.js';
import { buildReport, reportCatalog, toCSV, toPDF, shareTexts } from './core/reports.js';
import { categoriesSheet, quickExpenseForm, tripForm, expenseForm, advanceForm, settlementForm, memberForm, addFromContacts, importPeopleFile, pastePeople, rateForm } from './ui/forms.js';
import { bubblePanel, drawBubbles, rearrange, watchBubbleResize } from './ui/bubbles.js';
import { memberStatement } from './core/engine.js';
import { tipCard, tipsSheet, screenKey } from './ui/tips.js';
import { renderBackupScreen, backupAction, saveAutoSettings, syncBackupLog, checkLegacyStorage, backupSettings } from './ui/backup.js';

const main = () => $('#main');
// Bottom navigation (Advances sits under Expenses).
const NAV = [['summary', 'Home', 'home'], ['expenses', 'Expenses', 'receipt'], ['members', 'Members', 'people'], ['settle', 'Settle', 'scale'], ['reports', 'Reports', 'bars']];
const TAB_TITLE = { summary: 'Home', expenses: 'Expenses', advances: 'Advances', members: 'Members', settle: 'Settle up', reports: 'Reports' };
const STATUS = { active: ['Active', 'green'], completed: ['Completed', 'blue'], archived: ['Archived', ''] };
const chip = s => `<span class="chip ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || s}</span>`;
const balText = (b, code) => (b < 0 ? `<span class="neg">pays ${money(-b, code)}</span>` : b > 0 ? `<span class="pos">gets back ${money(b, code)}</span>` : '<span class="good">settled</span>');

// ------------------------------------------------------------------ database lifecycle
let driver = null;
S.openDb = async () => { driver = await openDriver(); S.store = await new Store(driver).init(); };
S.closeDb = async () => { try { await driver?.close(); } catch { /* already closed */ } };

// ------------------------------------------------------------------ rendering
S.refresh = render;
async function render() {
  try {
    renderBar();
    const tip = tipCard(screenKey());
    document.body.classList.toggle('is-start', S.view === 'start');
    if (S.view === 'start') main().innerHTML = await startView();
    else if (S.view === 'home') main().innerHTML = tip + await homeView();
    else if (S.view === 'trip') { const h = await tripView(); main().innerHTML = S.tab === 'summary' ? h.replace('</section>', '</section>' + tip) : tip + h; }
    else if (S.view === 'settings') main().innerHTML = tip + await settingsView();
    renderFab();
    drawBubbles(); watchBubbleResize(); refreshWidget();
  } catch (e) { console.error(e); main().innerHTML = `<div class="warn"><b>Something went wrong.</b><br>${esc(e.message)}</div><div class="acts"><button class="btn" data-act="home">Go to home</button></div>`; }
}

async function renderBar() {
  const bar = $('#bar'), tabs = $('#tabs');
  if (S.view === 'trip') {
    const t = await S.store.getTrip(S.tripId);
    if (!t) { S.view = 'home'; return render(); }
    // Home tab draws its own big header (cover photo); other tabs get a compact bar.
    bar.hidden = S.tab === 'summary';
    bar.innerHTML = S.tab === 'summary' ? '' : `<button class="icon" data-act="home" aria-label="Back to all trips">${icon('back')}</button><h1>${esc(t.name)}<span class="sub">${TAB_TITLE[S.tab] || ''} · ${esc(t.base_currency_code)}</span></h1><button class="icon" data-act="help" aria-label="Tips">?</button><button class="icon" data-act="trip-menu" aria-label="Trip options">${icon('dots')}</button>`;
    const on = S.tab === 'advances' ? 'expenses' : S.tab;
    tabs.hidden = false;
    tabs.innerHTML = NAV.map(([k, l, ic]) => `<button data-tab="${k}" aria-current="${on === k}"${on === k ? ' aria-label="' + l + ', current"' : ''}>${icon(ic, 26)}<span>${l}</span></button>`).join('');
  } else if (S.view === 'start') {
    bar.hidden = true; bar.innerHTML = ''; tabs.hidden = true; tabs.innerHTML = '';
  } else {
    bar.hidden = false;
    bar.innerHTML = S.view === 'settings' ? `<button class="icon" data-act="home" aria-label="Back">${icon('back')}</button><h1>Backup &amp; settings</h1><button class="icon" data-act="help" aria-label="Tips">?</button>` : `<button class="icon" data-act="start" aria-label="Start screen">${icon('back')}</button><h1>My trips</h1><button class="icon" data-act="help" aria-label="Tips">?</button><button class="icon" data-act="settings" aria-label="Backup and settings">⚙</button>`;
    tabs.hidden = true; tabs.innerHTML = '';
  }
}

function renderFab() {
  let f = $('.fab');
  const show = S.view === 'home' || (S.view === 'trip' && S.tab === 'expenses');
  if (!show) { f?.remove(); return; }
  if (!f) { f = document.createElement('button'); f.className = 'fab'; f.dataset.act = 'quick-exp'; document.body.appendChild(f); }
  f.classList.toggle('round', S.view === 'trip');
  f.setAttribute('aria-label', 'Add expense');
  f.innerHTML = S.view === 'trip' ? icon('plus', 34) : `${icon('plus', 24)} Expense`;
}

// ------------------------------------------------------------------ starting screen
async function startView() {
  const d = await S.store.dashboard();
  const last = d.trips.find(t => t.status === 'active') || null;
  return `<section class="start">
    <img class="st-logo" src="img/start-logo.jpg" alt="">
    <h1 class="st-title">Trip Splitter</h1><div class="st-line" aria-hidden="true"></div>
    <p class="st-tag">Split expenses. Settle easy.</p>
    <img class="st-hike" src="img/start-hikers.jpg" alt="">
    <div class="st-btns">
      <button class="st-new" data-act="new-trip"><span class="st-plus">${icon('plus', 26)}</span>Create New Trip</button>
      <button class="st-open" data-act="home"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>Open Existing Trip</button>
      ${last ? `<button class="st-cont" data-open="${esc(last.id)}">Continue “${esc(last.name)}” →</button>` : ''}
    </div>
    <img class="st-foot" src="img/start-foot.jpg" alt="">
  </section>`;
}

// ------------------------------------------------------------------ home / dashboard
async function homeView() {
  const d = await S.store.dashboard();
  if (!d.totalTrips) return `<div class="hero"><div class="big" style="font-size:34px">No trips yet</div><p>Create a trip, add the members, collect advances and record expenses. Everything stays on this phone.</p></div>
    <button class="btn big pri" data-act="new-trip">Create a trip</button>
    <div class="card" style="margin-top:18px"><b>Used the earlier Trip Splitter?</b><p class="mut" style="margin:6px 0 10px">In the old app tap “Save to phone” or “Backup”, then import that file here.</p><button class="btn" data-act="go-settings">Import old data</button></div>`;
  const groups = d.byCurrency.map(g => `<div class="card"><div><b style="font-size:18px">${esc(g.currency)} trips</b><div class="mut" style="font-size:14px">${g.trips} trip${g.trips > 1 ? 's' : ''} · ${g.active} active · ${g.members} participants</div></div>
    <div class="grid"><div><span class="lab">Advances</span><b>${money(g.advances, g.currency)}</b></div><div><span class="lab">Expenses</span><b>${money(g.expenses, g.currency)}</b></div>
    <div><span class="lab">To collect</span><b class="neg">${money(g.outstanding, g.currency)}</b></div><div><span class="lab">To refund</span><b class="pos">${money(g.refundable, g.currency)}</b></div></div></div>`).join('');
  const visible = d.trips.filter(t => S.showArchived || t.status !== 'archived');
  const pick = visible.find(t => t.id === S.homeTrip) || visible.find(t => t.status === 'active') || visible[0] || d.trips[0];
  S.homeTrip = pick.id;
  const { calc: pc, snap: ps } = await S.store.compute(pick.id);
  const chips = `<div class="tchips" role="tablist">${(visible.length ? visible : d.trips).map(t => `<button role="tab" data-htrip="${t.id}" aria-selected="${t.id === pick.id}">${esc(t.name)}</button>`).join('')}<button data-act="new-trip" aria-label="New trip">＋</button></div>`;
  const panel = bubblePanel(pick.id, pick.base_currency_code, withPhotos(pc.members, ps.members), { header: chips });
  return `${panel}<div class="acts" style="margin-top:0"><button class="btn pri" data-open="${pick.id}">Open trip</button><button class="btn" data-open="${pick.id}" data-go="settle">Settle up</button></div>
    <div class="row" style="margin-bottom:6px"><span class="lab grow">${d.totalTrips} trip${d.totalTrips > 1 ? 's' : ''} · ${d.activeTrips} active</span><button class="btn" data-act="new-trip">New trip</button></div>
    ${d.byCurrency.length > 1 ? '<p class="hint" style="margin:4px 0 10px">Totals are kept separate for each currency.</p>' : ''}${groups}
    <h2>Trips</h2><p class="hint" style="margin:-4px 0 8px">Tap a trip to see its summary, members, advances, expenses, settlements and reports.</p>
    ${d.trips.filter(t => S.showArchived || t.status !== 'archived').map(t => `<div class="card"><div class="item" data-open="${t.id}" role="button" tabindex="0" style="border:0;padding:0 0 8px"><b>${esc(t.name)}${chip(t.status)}</b><span class="num" style="font-size:26px;font-weight:800">›</span>
      <small>${esc(t.base_currency_code)} · ${dmy(t.start_date)}${t.end_date ? ' – ' + dmy(t.end_date) : ''} · ${t.member_count} member${t.member_count === 1 ? "" : "s"} · ${t.expense_count} expense${t.expense_count === 1 ? "" : "s"}</small></div>
      <div class="acts" style="margin:0"><button class="btn pri" data-open="${t.id}" data-go="summary">Open trip</button><button class="btn" data-open="${t.id}" data-go="advances">Advance</button><button class="btn" data-open="${t.id}" data-go="members">Members</button><button class="btn" data-open="${t.id}" data-go="settle">Settle</button></div></div>`).join('')}
    ${d.trips.some(t => t.status === 'archived') ? `<div class="acts"><button class="btn ghost" data-act="toggle-archived">${S.showArchived ? 'Hide archived trips' : `Show archived trips (${d.trips.filter(t => t.status === 'archived').length})`}</button></div>` : ''}
    <h2>Recent transactions</h2><div class="list">${d.recent.map(r => `<div class="item" data-open="${r.trip.id}"><span>${esc(r.text)}</span><span class="amt ${r.kind === 'expense' ? '' : 'pos'}">${money(r.amount, r.trip.base_currency_code, 'symbol')}</span><small>${dmy(r.date)} · ${esc(r.trip.name)} · ${r.kind}</small></div>`).join('') || '<p class="empty">Nothing recorded yet.</p>'}</div>`;
}

// ------------------------------------------------------------------ trip screens
async function tripView() {
  const { snap, calc } = await S.store.compute(S.tripId);
  S.last = { snap, calc }; S.cats = await S.store.listCategories();
  S.recurCount = (await S.store.listRecurring(S.tripId)).length;
  const code = snap.trip.base_currency_code;
  switch (S.tab) {
    case 'summary': return summaryTab(snap, calc, code);
    case 'expenses': return expensesTab(snap, calc, code);
    case 'advances': return advancesTab(snap, calc, code);
    case 'members': return membersTab(snap, calc, code);
    case 'settle': return settleTab(snap, calc, code);
    case 'reports': return reportsTab(snap, calc, code);
  }
  return '';
}

const longDate = iso => { try { return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return dmy(iso); } };
const shortDate = iso => { try { return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); } catch { return dmy(iso); } };
const tripDates = t => (t.end_date && t.end_date !== t.start_date ? `${shortDate(t.start_date)} – ${longDate(t.end_date)}` : longDate(t.start_date));

/** Big trip header: cover photo (or a dusk gradient), trip photo, name, dates, status and menu. */
function tripHero(trip) {
  const cover = photoUrl(trip.cover_file), st = STATUS[trip.status] || [trip.status, ''];
  return `<section class="thero${cover ? ' has-cover' : ''}">
    ${cover ? `<img class="thero-img" src="${esc(cover)}" alt="">` : '<div class="thero-art" aria-hidden="true"><i></i><i></i><i></i></div>'}<div class="thero-shade"></div>
    <div class="thero-top"><button class="icon glass" data-act="home" aria-label="Back to all trips">${icon('back')}</button><span class="grow"></span>
      <span class="spill s-${esc(trip.status)}"><i></i>${esc(st[0])}</span><button class="icon glass" data-act="trip-menu" aria-label="Trip options">${icon('dots')}</button></div>
    <div class="thero-id"><button class="tav" data-act="trip-cover" aria-label="${cover ? 'Change' : 'Add'} trip photo">${cover ? `<img src="${esc(cover)}" alt="">` : `<span>${esc(initials(trip.name))}</span>`}</button>
      <div class="grow"><h1>${esc(trip.name)}</h1><p>${esc(tripDates(trip))} · ${esc(trip.base_currency_code)}</p></div></div>
  </section>`;
}

function summaryTab(snap, calc, code) {
  const T = calc.totals, mx = calc.byCategory[0]?.[1] || 1, m = v => money(v, code, 'symbol', true);
  const fs = t => (t.length <= 6 ? 28 : t.length <= 7 ? 25 : t.length <= 9 ? 22 : t.length <= 11 ? 19 : 16);
  const tile = (ic, label, v, cls) => { const t = m(v); return `<div class="ftile ${cls}"><span class="fic">${icon(ic, 24)}</span><div class="grow"><span class="flab">${label}</span><b class="famt" style="font-size:${fs(t)}px">${t}</b></div></div>`; };
  return `${tripHero(snap.trip)}
    ${bubblePanel(snap.trip.id, code, withPhotos(calc.members, snap.members))}
    <h2 class="sech">${icon('coins', 30)}<span class="grow">Financial summary</span><button class="rbadge ${calc.reconciled ? 'ok' : 'bad'}" data-act="recon">${icon(calc.reconciled ? 'check' : 'alert', 18)}${calc.reconciled ? 'Reconciled' : 'Check'}</button></h2>
    <div class="ftiles">
      ${tile('wallet', 'Cash in hand', T.cash, T.cash < 0 ? 't-pink' : 't-green')}
      ${tile('receipt', 'Total expenses', T.expenses, 't-blue')}
      ${tile('down', 'To collect', T.outstanding, 't-pink')}
      ${tile('up', 'To refund', T.refundable, 't-green')}
    </div>
    ${T.cash < 0 ? `<p class="warn">The fund has spent ${money(-T.cash, code)} more than it received. Collect more advance.</p>` : ''}
    <div class="acstrip" aria-label="Fund by account">${icon('card', 28)}
      <span class="acv">${calc.accounts.map(a => `<span><small>${esc(a.name)}</small><b>${m(a.balance)}</b></span>`).join('')}</span></div>
    <button class="cta" data-act="quick-exp">${icon('plus', 30)}Add Expense</button>
    <div class="acts2"><button class="btn" data-act="add-adv">${icon('down', 20)} Advance</button><button class="btn" data-tab="settle">${icon('scale', 20)} Settle up</button></div>
    <details class="card more"><summary>More details</summary>
      <div class="grid"><div><span class="lab">Advances</span><b>${m(T.advances)}</b></div><div><span class="lab">From fund</span><b>${m(T.fund_expenses)}</b></div>
        <div><span class="lab">Paid personally</span><b>${m(T.personal_expenses)}</b></div>
        ${T.income ? `<div><span class="lab">Income received</span><b class="pos">${m(T.income)}</b></div><div><span class="lab">Net spent</span><b>${m(T.net_spent)}</b></div>` : ''}</div>
      ${calc.foreign.length ? `<p class="hint">${calc.foreign.length} expense${calc.foreign.length > 1 ? 's were' : ' was'} entered in another currency and converted to ${code}.</p>` : ''}
    </details>
    <h2 class="sech">${icon('bars', 28)}Spending by category</h2>${calc.byCategory.length ? `<div class="card"><div class="bars">${calc.byCategory.map(([c, v]) => `<div><span>${esc(c)}</span><i style="width:${(v / mx * 100).toFixed(1)}%"></i><span class="num">${money(v, code, 'symbol')}</span></div>`).join('')}</div></div>` : '<p class="empty">No expenses yet.</p>'}`;
}

/** Expenses | Advances switch at the top of both lists. */
const moneySeg = on => `<div class="pseg" role="group" aria-label="Show"><button data-tab="expenses" aria-pressed="${on === 'expenses'}">Expenses</button><button data-tab="advances" aria-pressed="${on === 'advances'}">Advances</button></div>`;

function expensesTab(snap, calc, code) {
  const f = S.filters, cats = [...new Set([...(S.cats || []).map(c => c.name), ...snap.expenses.map(e => e.category_name)])];
  let L = snap.expenses.slice().reverse();
  if (f.cat) L = L.filter(e => e.category_name === f.cat);
  if (f.payer) L = L.filter(e => e.payers?.length ? e.payers.some(p => (f.payer === 'fund' ? p.payer_type === 'fund' : p.member_id === f.payer)) : (f.payer === 'fund' ? e.paid_by_type === 'fund' : e.paid_by_member_id === f.payer));
  const total = L.reduce((a, e) => a + (e.kind === 'income' ? -1 : 1) * e.converted_amount_minor, 0), on = f.cat || f.payer;
  const nm = id => snap.members.find(m => m.id === id)?.name || '?';
  return `${moneySeg('expenses')}<div class="filters"><select class="inp" id="f-cat"><option value="">All categories</option>${cats.map(c => `<option${c === f.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select class="inp" id="f-payer"><option value="">Paid by anyone</option><option value="fund"${f.payer === 'fund' ? ' selected' : ''}>Common fund</option>${snap.members.map(m => `<option value="${m.id}"${f.payer === m.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
    ${S.recurCount ? `<div class="acts" style="margin:8px 0 0"><button class="btn ghost" data-act="recurring">🔁 Recurring expenses (${S.recurCount})</button></div>` : ''}
    ${on ? `<div class="warn row"><span class="grow">Filter on: ${L.length} of ${snap.expenses.length} expenses</span><button class="btn" data-act="clear-f">Show all</button></div>` : ''}
    <p class="mut">${L.length} ${L.length === 1 ? 'entry' : 'entries'} · ${money(total, code)}</p>
    ${txList(snap, code, L)}`;
}

function advancesTab(snap, calc, code) {
  const L = snap.advances.slice().reverse();
  return `${moneySeg('advances')}<div class="acts"><button class="btn pri big" data-act="add-adv">+ Add advance</button></div>
    <p class="mut">Total ${money(calc.totals.advances, code)} from ${new Set(snap.advances.map(a => a.member_id)).size} of ${snap.members.length} members</p>
    <div class="list">${L.map(a => `<div class="item" data-adv="${a.id}" role="button" tabindex="0"><b>${esc(a.member_name)}<span class="chip">${a.account_kind.toUpperCase()}</span></b><span class="amt">${money(a.amount_minor, code, 'symbol')}</span><small>${dmy(a.date)}${a.reference ? ' · ref ' + esc(a.reference) : ''}${a.note ? ' · ' + esc(a.note) : ''}</small></div>`).join('') || '<p class="empty">No advances yet.</p>'}</div>
    <h2>Per member</h2><div class="list">${calc.members.map(m => `<div class="item"><span>${esc(m.name)}</span><span class="num">${money(m.advances, code)}</span></div>`).join('')}</div>`;
}

function membersTab(snap, calc, code) {
  return `<div class="acts"><button class="btn pri" data-act="add-mem">+ Add member</button>${canPickContact ? '<button class="btn" data-act="mem-contacts">From contacts</button>' : ''}</div>
    <div class="acts"><button class="btn" data-act="mem-wa">From WhatsApp group</button><button class="btn" data-act="mem-vcf">Contacts file (.vcf)</button><button class="btn ghost" data-act="mem-paste">Paste names</button></div>
    <p class="hint">WhatsApp group: in WhatsApp open the group → ⋮ → More → Export chat → Without media, save the file, then choose it here.</p>
    <p class="mut">${snap.members.length} members</p>
    <div class="list">${snap.members.map(m => `<div class="item" data-mem="${m.id}" role="button" tabindex="0"><b>${esc(m.name)}${m.is_organiser ? '<span class="chip">organiser</span>' : ''}${(m.default_units || '1') !== '1' ? `<span class="chip blue">×${esc(m.default_units)}</span>` : ''}</b><span class="mut num">${esc(m.phone)}</span>${m.notes ? `<small>${esc(m.notes)}</small>` : ''}</div>`).join('')}</div>`;
}

function settleTab(snap, calc, code) {
  const flags = new Map((snap.legacyFlags || []).map(f => [f.member_id, f]));
  const others = calc.members.filter(m => !m.is_organiser), org = calc.members.find(m => m.is_organiser);
  return `<div class="grid"><div><span class="lab">To collect</span><b class="neg">${money(calc.totals.outstanding, code)}</b></div><div><span class="lab">To refund</span><b class="pos">${money(calc.totals.refundable, code)}</b></div></div>
    ${org ? `<p class="hint">Organiser ${esc(org.name)}: ${org.balance >= 0 ? 'the fund owes you' : 'you owe the fund'} ${money(Math.abs(org.balance), code)}. When everyone else is settled, this equals the cash in hand.</p>` : ''}
    <div class="acts"><button class="btn pri" data-speak="${snap.trip.id}">🔊 Who should pay?</button><button class="btn" data-act="share-final">Share final settlement</button><button class="btn ghost" data-act="share-summary">Share trip summary</button></div>
    <div class="list">${others.map(m => `<div class="card" style="margin:10px 0"><div class="row"><b class="grow" style="font-size:19px">${esc(m.name)}</b><span style="font-size:19px;font-weight:800">${balText(m.balance, code)}</span></div>
      <div class="mut" style="font-size:14px">share ${money(m.share, code)} · advances ${money(m.advances, code)} · paid personally ${money(m.personal, code)} · paid to organiser ${money(m.paid_in, code)} · refunded ${money(m.refunds, code)}</div>
      ${flags.has(m.id) ? `<p class="hint" style="margin:6px 0 0">Old app: ticked “settled” when the balance was ${money(flags.get(m.id).balance_minor, code)}. That was only a tick, not a payment — record the payment if it was made.</p>` : ''}
      <div class="acts" style="margin-bottom:0"><button class="btn ${m.balance ? 'pri' : 'ghost'}" data-settle="${m.id}">${m.balance < 0 ? 'Record payment' : m.balance > 0 ? 'Record refund' : 'Record entry'}</button>
      <button class="btn ghost" data-stmt="${m.id}">Statement</button>${m.balance < 0 ? `<button class="btn ghost" data-remind="${m.id}">Reminder</button>` : ''}</div></div>`).join('') || '<p class="empty">Add members first.</p>'}</div>
    <h2>Settlement history</h2><div class="list">${snap.settlements.slice().reverse().map(s => { const rev = snap.settlements.some(x => x.reverses_id === s.id);
      return `<div class="item"><b>${s.reverses_id ? 'Reversal · ' : ''}${esc(s.member_name)} ${s.direction === 'member_to_organiser' ? '→ organiser' : '← refund'}</b><span class="amt ${s.reverses_id ? 'neg' : ''}">${s.reverses_id ? '−' : ''}${money(s.amount_minor, code, 'symbol')}</span>
      <small>${dmy(s.date)} · ${s.account_kind.toUpperCase()}${s.reference ? ' · ' + esc(s.reference) : ''}${s.note ? ' · ' + esc(s.note) : ''}${rev ? ' · <b>reversed</b>' : ''}${!s.reverses_id && !rev ? ` · <button class="btn ghost" style="min-height:40px;margin-top:6px" data-reverse="${s.id}">Reverse</button>` : ''}</small></div>`; }).join('') || '<p class="empty">No settlements recorded yet.</p>'}</div>`;
}

function statsHtml(snap, calc, code) {
  if (!snap.expenses.some(e => e.kind !== 'income')) return '<p class="empty">Charts appear after the first expense.</p>';
  const days = calc.byDate, dmax = Math.max(1, ...days.map(d => d[1])), cats = calc.byCategory, cmax = Math.max(1, ...cats.map(c => c[1]));
  const ms = calc.members.filter(m => m.share > 0).sort((a, b) => b.share - a.share), smax = Math.max(1, ...ms.map(m => m.share));
  const avg = days.length ? Math.round(calc.totals.expenses / days.length) : 0, top = days.reduce((a, d) => (d[1] > a[1] ? d : a), ['', 0]);
  const PAL = ['#e0524a', '#0e8f7e', '#d9902f', '#5b6fd6', '#a04fb3', '#2f9e44', '#c2558a', '#7a8691'];
  return `<div class="grid"><div><span class="lab">Total spent</span><b>${money(calc.totals.expenses, code, 'symbol', true)}</b></div><div><span class="lab">Per day (avg)</span><b>${money(avg, code, 'symbol', true)}</b></div>
      <div><span class="lab">Costliest day</span><b>${dmy(top[0]).slice(0, 5)} · ${money(top[1], code, 'symbol', true)}</b></div><div><span class="lab">Per member (avg)</span><b>${money(Math.round(calc.totals.expenses / Math.max(1, snap.members.length)), code, 'symbol', true)}</b></div></div>
    <h3 class="chh">Spending per day</h3>
    <div class="vbars scroll" role="img" aria-label="Spending per day">${days.map(([d, v]) => `<div class="vb"><span class="vbv">${money(v, code, 'symbol', true)}</span><i style="height:${Math.max(2, v / dmax * 72).toFixed(1)}%"></i><span class="vbl">${dmy(d).slice(0, 5)}</span></div>`).join('')}</div>
    <h3 class="chh">By category</h3>
    <div class="hbars">${cats.map(([c, v], i) => `<div><span class="hbl">${esc(c)}</span><span class="hbt"><i style="width:${(v / cmax * 100).toFixed(1)}%;background:${PAL[i % PAL.length]}"></i></span><span class="num">${money(v, code, 'symbol', true)} <small class="mut">${(v * 100 / calc.totals.expenses).toFixed(0)}%</small></span></div>`).join('')}</div>
    <h3 class="chh">Share per member</h3>
    <div class="hbars">${ms.map(m => `<div data-mstate="${m.id}" data-trip="${snap.trip.id}" style="cursor:pointer"><span class="hbl">${esc(m.name)}</span><span class="hbt"><i style="width:${(m.share / smax * 100).toFixed(1)}%;background:hsl(${[...m.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 45% 45%)"></i></span><span class="num">${money(m.share, code, 'symbol', true)}</span></div>`).join('')}</div>`;
}

function reportsTab(snap, calc, code) {
  return `<h2 style="margin-top:4px">Statistics</h2>${statsHtml(snap, calc, code)}<h2>Reports</h2><div class="acts"><button class="btn pri" data-act="pdf-all">PDF: all reports</button><button class="btn" data-act="csv-all">CSV: all reports</button></div>
    <div class="list">${reportCatalog().map(([k, l]) => `<div class="item" data-report="${k}" role="button" tabindex="0"><b>${l}</b><span class="mut">›</span></div>`).join('')}
    <div class="item" data-act="report-stmt" role="button" tabindex="0"><b>Individual member statement</b><span class="mut">›</span></div></div>
    <h2>Exchange rates</h2><div class="acts"><button class="btn" data-act="add-rate">Save a rate</button></div><div id="rates"></div>`;
}

async function ratesList() {
  const el = $('#rates'); if (!el) return;
  const L = await S.store.listRates(S.tripId);
  el.innerHTML = `<div class="list">${L.map(r => `<div class="item"><b>1 ${esc(r.from_code)} = ${esc(r.rate)} ${esc(r.to_code)}</b><span class="mut">${dmy(r.rate_date)}</span><small>${esc(r.source)}${r.note ? ' · ' + esc(r.note) : ''}</small></div>`).join('') || '<p class="empty">No rates saved. Rates entered with expenses appear here.</p>'}</div>`;
}

// ------------------------------------------------------------------ reports
let fontCache = null;
async function fonts() {
  if (fontCache) return fontCache;
  const bin = async u => { const b = new Uint8Array(await (await fetch(u)).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return s; };
  try { fontCache = { regular: await bin('fonts/DejaVuSans.ttf'), bold: await bin('fonts/DejaVuSans-Bold.ttf') }; } catch { fontCache = null; }
  return fontCache;
}
const fileBase = t => (t.name.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().replace(/\s+/g, ' ') || 'Trip');

function reportTable(r) {
  const cell = (c, v) => (c.money ? (v === '' || v === undefined ? '' : money(v, r.cur.code, 'symbol')) : esc(v ?? ''));
  return `<div class="scroll"><table><thead><tr>${r.columns.map(c => `<th${c.money || c.align ? ' class="num"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${r.rows.map(row => `<tr>${r.columns.map(c => `<td${c.money || c.align ? ' class="num"' : ''}>${cell(c, row[c.key])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}" class="mut">No entries.</td></tr>`}</tbody>
    ${r.total ? `<tfoot><tr>${r.columns.map(c => `<td${c.money || c.align ? ' class="num"' : ''}>${cell(c, r.total[c.key])}</td>`).join('')}</tr></tfoot>` : ''}</table></div>
    ${(r.notes || []).map(n => `<p class="hint" style="margin:8px 0">${esc(n)}</p>`).join('')}${(r.sections || []).map(s => `<h2>${esc(s.title)}</h2>${reportTable(s)}`).join('')}`;
}

async function openReport(kind, opts = {}) {
  const { snap, calc } = await S.store.compute(S.tripId);
  const r = buildReport(kind, snap, calc, opts), name = `${fileBase(snap.trip)} - ${r.title.replace(/[^\p{L}\p{N} _.-]/gu, '')}`;
  const texts = shareTexts(snap, calc);
  sheet({ title: r.title, body: reportTable(r), actions: [
    { label: 'PDF', onClick: async () => { await shareFile(name + '.pdf', await toPDF(r, await fonts()), 'application/pdf'); } },
    { label: 'CSV', onClick: async () => { await shareFile(name + '.csv', toCSV(r), 'text/csv'); } },
    ...(kind === 'statement' ? [{ label: 'Share text', cls: 'pri', onClick: async () => { const x = await shareText(r.title, texts.statement(opts.memberId)); if (x === 'copied') toast('Copied'); } }] : [])
  ] });
}

async function pickMember(title) {
  const ms = (await S.store.listMembers(S.tripId));
  return new Promise(res => { let c = null; const h = sheet({ title, body: `<div class="list">${ms.map(m => `<div class="item" data-m="${m.id}" role="button"><b>${esc(m.name)}</b><span class="mut">›</span></div>`).join('')}</div>`,
    onMount(el) { el.addEventListener('click', e => { const it = e.target.closest('[data-m]'); if (it) { c = it.dataset.m; h.close(); } }); }, onClose: () => res(c) }); });
}

// ------------------------------------------------------------------ transaction list (grouped by month, avatars)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
export const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
export const avatar = (name, size = 'md', photo = '') => { const u = photoUrl(photo); return u ? `<span class="av av-${size} av-img" aria-hidden="true"><img src="${esc(u)}" alt=""></span>` : `<span class="av av-${size}" style="--h:${hue(name)}" aria-hidden="true">${esc(initials(name))}</span>`; };
const withPhotos = (calcMembers, members) => calcMembers.map(m => ({ ...m, photo: photoUrl(members.find(x => x.id === m.id)?.photo_file) }));
const timeOf = iso => { const d = new Date(iso); if (isNaN(d)) return ''; let h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0'); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return `${h}:${m} ${ap}`; };

function txList(snap, code, L) {
  if (!L.length) return '<p class="empty">No expenses yet. Tap “+ Expense”.</p>';
  const nm = id => snap.members.find(m => m.id === id)?.name || '?', ph = id => snap.members.find(m => m.id === id)?.photo_file || '';
  const groups = new Map();
  for (const e of L) { const k = e.date.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  return [...groups.entries()].map(([k, list]) => {
    const [y, mo] = k.split('-'), tot = list.reduce((a, e) => a + (e.kind === 'income' ? -1 : 1) * e.converted_amount_minor, 0);
    return `<details class="txg" open><summary><span>${MONTHS[+mo - 1]} ${y}</span><span class="mut">${money(tot, code, 'symbol')}</span></summary>
      ${list.map(e => {
        const inc = e.kind === 'income', multi = e.payers?.length > 1;
        const payer = multi ? e.payers.map(p => p.payer_type === 'fund' ? 'Fund' : nm(p.member_id)).join(', ').replace(/, ([^,]*)$/, ' & $1') : e.paid_by_type === 'fund' ? 'Common fund' : nm(e.paid_by_member_id);
        const shares = e.shares.map(x => nm(x.member_id)), sids = e.shares.map(x => x.member_id), more = Math.max(0, shares.length - 3);
        const fx = e.original_currency_code !== code ? `<span class="txfx">${money(e.original_amount_minor, e.original_currency_code, 'code')}</span>` : '';
        return `<div class="tx" data-exp="${e.id}" role="button" tabindex="0">
          ${multi ? `<span class="av av-md av-more" aria-hidden="true">${e.payers.length}</span>` : e.paid_by_type === 'fund' ? `<span class="av av-md av-fund" aria-hidden="true">${esc(curOf(code).symbol.slice(0, 3))}</span>` : avatar(payer, 'md', ph(e.paid_by_member_id))}
          <div class="txm"><div class="txt">${esc(e.description || e.category_name)}${e.recurring_id ? ' <span aria-label="repeating expense">🔁</span>' : ''}${e.receipt_count ? ' <span class="clip" aria-label="has receipt">📎</span>' : ''}</div>
            <div class="txd">${dmy(e.date)} · ${timeOf(e.created_at)}</div>
            <div class="txp">${inc ? `<span class="chip green" style="margin:0 6px 0 0">income</span><b>${esc(payer)}</b> received for` : `<b>${esc(payer)}</b> paid for`}</div></div>
          <div class="txr"><div class="txa${inc ? ' pos' : ''}">${inc ? '+' : ''}${money(e.converted_amount_minor, code, 'symbol', true)}</div>${fx}
            <div class="avs" aria-label="Shared by ${esc(shares.join(', '))}">${sids.slice(0, 3).map(id => avatar(nm(id), 'sm', ph(id))).join('')}${more ? `<span class="av av-sm av-more">+${more}</span>` : ''}</div></div>
        </div>`; }).join('')}</details>`;
  }).join('');
}

// ------------------------------------------------------------------ member statement sheet (from a bubble or list row)
async function memberSheet(tripId, memberId) {
  const { snap, calc } = await S.store.compute(tripId);
  const code = snap.trip.base_currency_code, m = calc.members.find(x => x.id === memberId), mem = snap.members.find(x => x.id === memberId);
  if (!m) return;
  const st = memberStatement(snap, memberId), sh = snap.expenses.filter(e => e.shares.some(x => x.member_id === memberId)).length;
  const cls = m.balance > 0 ? 'pos' : m.balance < 0 ? 'neg' : 'good';
  const row = (l, v, sign) => `<tr><td>${l}</td><td class="num">${sign}${money(v, code)}</td></tr>`;
  const flag = (snap.legacyFlags || []).find(f => f.member_id === memberId);
  sheet({
    title: m.name,
    body: `<div class="mhead">${avatar(m.name, 'lg', mem?.photo_file)}<div><div class="lab">${m.is_organiser ? 'Organiser · ' : ''}${esc(mem?.phone || '')}</div>
        <div class="big ${cls}" style="font-size:clamp(26px,8vw,38px);white-space:nowrap;word-break:normal">${m.balance > 0 ? '+' : ''}${money(m.balance, code, 'symbol')}</div>
        <div style="font-weight:700" class="${cls}">${m.balance > 0 ? (m.is_organiser ? 'the fund owes you' : 'to receive from the organiser') : m.balance < 0 ? (m.is_organiser ? 'you owe the fund' : 'to pay the organiser') : 'fully settled'}</div></div></div>
      <table><tbody>
        ${row('Advances given', m.advances, '+')}${row('Expenses paid personally', m.personal, '+')}${row('Payments to organiser', m.paid_in, '+')}
        ${row(`Share of expenses (${sh} expense${sh === 1 ? '' : 's'})`, m.share, '−')}${row('Refunds received', m.refunds, '−')}
      </tbody><tfoot><tr><td>Net balance</td><td class="num ${cls}">${money(m.balance, code)}</td></tr></tfoot></table>
      ${flag ? `<p class="hint" style="margin-top:10px">Old app showed a “settled” tick at ${money(flag.balance_minor, code)}. It is not counted as a payment.</p>` : ''}
      <h2>Statement</h2><div class="stl">${st.lines.map(l => `<div class="stx"><div><div class="txt" style="font-size:16px">${esc(l.text)}</div><div class="txd">${dmy(l.date)}${l.ref ? ' · ' + esc(l.ref) : ''}</div></div>
        <div class="num"><div style="font-weight:800" class="${l.credit ? 'pos' : 'neg'}">${l.credit ? '+' + money(l.credit, code, 'symbol', true) : '−' + money(l.debit, code, 'symbol', true)}</div><div class="txd">bal ${money(l.balance, code, 'symbol', true)}</div></div></div>`).join('') || '<p class="empty">No entries yet.</p>'}</div>`,
    actions: [
      { label: '🔊', onClick: async () => { await sayText(memberText(m, code, S.prefs.speechLang || 'en')); } },
      { label: 'Share', onClick: async () => { if ((await shareText('Statement', shareTexts(snap, calc).statement(memberId))) === 'copied') toast('Copied'); } },
      { label: 'PDF', onClick: async () => { const r = buildReport('statement', snap, calc, { memberId }); await shareFile(`${fileBase(snap.trip)} - ${m.name} statement.pdf`, await toPDF(r, await fonts()), 'application/pdf'); } },
      ...(!m.is_organiser ? [{ label: m.balance < 0 ? 'Record payment' : m.balance > 0 ? 'Record refund' : 'Settle', cls: 'pri', onClick: async h => { h.close(); S.tripId = S.tripId || tripId; await settlementForm(tripId, memberId); } }] : [])
    ]
  });
}

async function recurringSheet() {
  const tripId = S.tripId, L = await S.store.listRecurring(tripId), code = S.last.snap.trip.base_currency_code;
  const F = { daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
  const h = sheet({ title: 'Recurring expenses', body: `<p class="hint" style="margin-top:0">These expenses are added automatically on their dates when you open the app. Stopping keeps the ones already added.</p>
    <div class="list">${L.map(r => `<div class="card" style="margin:10px 0"><div class="row"><b class="grow" style="font-size:18px">${esc(r.template.description || 'Expense')}</b><b>${money(r.template.original_amount_minor, r.template.original_currency_code || code, 'symbol', true)}</b></div>
      <div class="mut">${F[r.frequency]} · from ${dmy(r.anchor_date)}${r.end_date ? ' to ' + dmy(r.end_date) : ''} · ${r.expense_count} added</div>
      <div>${r.active ? `Next: <b>${dmy(r.next_date)}</b>` : `<span class="neg">Stopped${r.stop_reason ? ' — ' + esc(r.stop_reason) : ''}</span>`}</div>
      <div class="acts" style="margin-bottom:0">${r.active ? `<button class="btn" data-rstop="${r.id}">Stop</button>` : ''}<button class="btn ghost" data-rdel="${r.id}">Remove rule</button></div></div>`).join('') || '<p class="empty">No recurring expenses.</p>'}</div>`,
    onMount(el) { el.addEventListener('click', async e => {
      const s1 = e.target.closest('[data-rstop]'), d1 = e.target.closest('[data-rdel]');
      try {
        if (s1 && await confirmDlg('Stop this repeating expense? Expenses already added stay.', { ok: 'Stop', danger: true })) { await S.store.stopRecurring(s1.dataset.rstop); h.close(); await render(); recurringSheet(); }
        if (d1 && await confirmDlg('Remove this rule? Expenses already added stay in the trip; only the repeating stops.', { ok: 'Remove', danger: true })) { await S.store.deleteRecurring(d1.dataset.rdel); h.close(); await render(); }
      } catch (ex) { alertDlg(ex.message); }
    }); } });
}

/** Add any recurring expenses that have become due (on start and when the app comes back to the front). */
async function catchUpRecurring() {
  try { const added = await S.store.generateDue(todayLocal()); if (added.length) { toast(`🔁 ${added.length} recurring expense${added.length > 1 ? 's' : ''} added`, 3500); await render(); } }
  catch (e) { console.warn(e); }
}
const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ------------------------------------------------------------------ home-screen widget & quick add
let widgetTimer;
function refreshWidget() {
  clearTimeout(widgetTimer);
  widgetTimer = setTimeout(async () => {
    try {
      const trips = await S.store.listTrips();
      const t = trips.find(x => x.id === (S.view === 'trip' ? S.tripId : S.homeTrip)) || trips.find(x => x.status === 'active') || trips[0];
      if (!t) { await updateWidget({ title: 'Trip Splitter', line1: 'Tap to start a trip', line2: '', tone: 'pos' }); return; }
      S.widgetTrip = t.id; await S.store.setSetting('widget_trip', t.id);
      const { calc } = await S.store.compute(t.id), code = t.base_currency_code;
      const owing = calc.members.filter(m => !m.is_organiser && m.balance < 0).sort((a, b) => a.balance - b.balance);
      await updateWidget({ title: t.name, tone: owing.length ? 'neg' : 'pos',
        line1: owing.length ? `${owing[0].name} should pay next · owes ${money(-owing[0].balance, code, 'symbol', true)}` : 'Everyone is settled ✓',
        line2: `Cash ${money(calc.totals.cash, code, 'symbol', true)} · Spent ${money(calc.totals.expenses, code, 'symbol', true)}` });
    } catch (e) { console.warn(e); }
  }, 400);
}

/** Open the quick expense screen for the widget's trip (from the widget button or the app-icon shortcut). */
async function openQuickAdd() {
  closeTop();
  const id = S.widgetTrip || (await S.store.getSetting('widget_trip', null));
  const trips = await S.store.listTrips();
  const t = trips.find(x => x.id === id && x.status === 'active') || trips.find(x => x.status === 'active');
  if (!t) { await quickExpense(); return; }
  S.view = 'trip'; S.tripId = t.id; S.tab = 'expenses'; await render();
  await quickExpenseForm(t.id);
}
function handleLink(url) {
  if (!url) return;
  if (url.includes('quick-expense')) openQuickAdd();
}

// ------------------------------------------------------------------ speak "who should pay"
async function sayText(text) {
  const lang = S.prefs.speechLang || 'en';
  const r = await speak(text, lang);
  if (r === 'no-voice') {
    if (lang === 'ml') { await alertDlg('No Malayalam voice is installed on this phone.\n\nOpen phone Settings → search “Text-to-speech” → Preferred engine (Speech Services by Google) → ⚙ → Install voice data → Malayalam. Until then English is used.', 'Malayalam voice missing'); await speak(text.replace(/[^\x00-\x7F]+/g, ' '), 'en'); }
    else toast('Speech is not available on this device');
  }
}
async function tripMenu() {
  const t = await S.store.getTrip(S.tripId); if (!t) return;
  const items = [['edit-trip', '✎', 'Edit trip details'], ['cover-pick', '🖼', t.cover_file ? 'Change cover photo' : 'Add cover photo'], ['cover-cam', '📷', 'Take cover photo'],
    ...(t.cover_file ? [['cover-remove', '🗑', 'Remove cover photo']] : []), ['speak', '🔊', 'Say who should pay'], ['help', '?', 'Tips for this screen']];
  const pick = await new Promise(res => {
    let c = null;
    const h = sheet({ title: t.name, body: `<div class="list menu">${items.map(([a, i, l]) => `<div class="item" data-m="${a}" role="button" tabindex="0"><b><span class="mi">${i}</span>${l}</b></div>`).join('')}</div>`,
      onMount(el) { el.addEventListener('click', e => { const it = e.target.closest('[data-m]'); if (it) { c = it.dataset.m; h.close(); } }); }, onClose: () => res(c) });
  });
  if (!pick) return;
  if (pick.startsWith('cover-')) return setCover(pick);
  if (pick === 'speak') return speakTrip(S.tripId);
  return acts[pick]?.();
}

async function setCover(kind) {
  if (kind === 'cover-remove') {
    if (!(await confirmDlg('Remove the cover photo of this trip?', { ok: 'Remove' }))) return;
    const old = await S.store.setTripCover(S.tripId, ''); await deletePhotoFiles([old]); toast('Cover photo removed'); return render();
  }
  const name = await captureMemberPhoto(kind === 'cover-cam', 1400); if (!name) return;
  const old = await S.store.setTripCover(S.tripId, name); if (old) await deletePhotoFiles([old]);
  toast('Cover photo saved'); render();
}

async function speakTrip(tripId) {
  const { snap, calc } = await S.store.compute(tripId);
  await sayText(whoShouldPayText(snap.trip.name, calc.members, calc.totals, snap.trip.base_currency_code, S.prefs.speechLang || 'en'));
}

// ------------------------------------------------------------------ settings
async function settingsView() {
  const v = await appVersion(), st = await S.store.stats();
  return `${await renderBackupScreen()}
    <h2>Categories</h2><div class="card"><p style="margin-top:0">Add your own expense categories, rename them or delete ones you do not use.</p><div class="acts" style="margin-bottom:0"><button class="btn" data-act="categories">Edit categories</button></div></div>
    <h2>Display</h2><div class="card">
      <label class="f">Money format<select id="pref-style">${[['symbol_code', '₹1,500.00 INR'], ['symbol', '₹1,500.00'], ['code', 'INR 1,500.00']].map(([k, l]) => `<option value="${k}"${S.prefs.style === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="chk"><input type="checkbox" id="pref-tips"${S.prefs.tipsOff ? '' : ' checked'}> Show tips on screens</label>
      <label class="chk"><input type="checkbox" id="pref-calc"${S.prefs.calcOff ? '' : ' checked'}> Calculator keypad for amounts</label>
      <div class="acts"><button class="btn ghost" data-act="tips-reset">Show all tips again</button></div>
      <label class="f">Spoken language (🔊 Who should pay?)<select id="pref-speech"><option value="en"${(S.prefs.speechLang || 'en') === 'en' ? ' selected' : ''}>English</option><option value="ml"${S.prefs.speechLang === 'ml' ? ' selected' : ''}>മലയാളം (Malayalam)</option></select></label>
      <div class="acts"><button class="btn ghost" data-act="test-voice">Test voice</button></div>
      <label class="f">Number grouping<select id="pref-locale">${[['en-IN', '1,23,456.78 (Indian)'], ['en-US', '123,456.78 (International)'], ['de-DE', '123.456,78 (European)']].map(([k, l]) => `<option value="${k}"${S.prefs.locale === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <h2>About</h2><div class="card"><p style="margin-top:0">Trip Splitter ${esc(v.version)}${v.build ? ' (build ' + esc(v.build) + ')' : ''}<br>Database schema ${st.schema_version} · ${st.counts.trips} trips · ${st.counts.expenses} expenses · ${st.counts.receipts} receipts<br>
      Currencies: ${CURRENCIES.length} (${esc(CURRENCY_SOURCE)})</p>
      <p class="hint" style="margin:0">Works fully offline. No account, no ads, no internet access. Your data stays on this phone and in the backups you make.</p></div>`;
}

// ------------------------------------------------------------------ events
async function quickExpense() {
  if (S.view === 'trip') return expenseForm(S.tripId);
  const trips = (await S.store.listTrips()).filter(t => t.status === 'active');
  if (!trips.length) { if (await confirmDlg('There is no active trip. Create one now?', { ok: 'New trip' })) tripForm(); return; }
  if (trips.length === 1) return expenseForm(trips[0].id);
  const id = await new Promise(res => { let c = null; const h = sheet({ title: 'Expense for which trip?', body: `<div class="list">${trips.map(t => `<div class="item" data-t="${t.id}" role="button"><b>${esc(t.name)}</b><span class="mut">${esc(t.base_currency_code)}</span></div>`).join('')}</div>`,
    onMount(el) { el.addEventListener('click', e => { const it = e.target.closest('[data-t]'); if (it) { c = it.dataset.t; h.close(); } }); }, onClose: () => res(c) }); });
  if (id) expenseForm(id);
}

const acts = {
  home: () => { S.view = 'home'; S.tripId = null; render(); },
  start: () => { S.view = 'start'; S.tripId = null; render(); },
  settings: () => { S.view = 'settings'; render(); }, 'go-settings': () => { S.view = 'settings'; render(); },
  'new-trip': () => tripForm(), 'edit-trip': () => tripForm(S.tripId), 'quick-exp': quickExpense,
  'add-adv': () => advanceForm(S.tripId), 'add-mem': () => memberForm(S.tripId), 'mem-contacts': () => addFromContacts(S.tripId),
  'mem-wa': () => importPeopleFile(S.tripId, 'wa'), 'mem-vcf': () => importPeopleFile(S.tripId, 'vcf'), 'mem-paste': () => pastePeople(S.tripId),
  'clear-f': () => { S.filters = { cat: '', payer: '', q: '' }; render(); },
  'share-final': async () => { const { snap, calc } = await S.store.compute(S.tripId); if ((await shareText('Final settlement', shareTexts(snap, calc).final())) === 'copied') toast('Copied'); },
  'share-summary': async () => { const { snap, calc } = await S.store.compute(S.tripId); if ((await shareText('Trip summary', shareTexts(snap, calc).summary())) === 'copied') toast('Copied'); },
  'report-stmt': async () => { const m = await pickMember('Statement for'); if (m) openReport('statement', { memberId: m }); },
  'pdf-all': async () => { const { snap, calc } = await S.store.compute(S.tripId); toast('Making PDF…'); const all = reportCatalog().map(([k]) => buildReport(k, snap, calc)); await shareFile(`${fileBase(snap.trip)} - reports.pdf`, await toPDF(all, await fonts()), 'application/pdf'); },
  'csv-all': async () => { const { snap, calc } = await S.store.compute(S.tripId); await shareFile(`${fileBase(snap.trip)} - reports.csv`, toCSV(reportCatalog().map(([k]) => buildReport(k, snap, calc))), 'text/csv'); },
  'add-rate': () => rateForm(S.tripId),
  help: () => tipsSheet(screenKey()),
  'trip-menu': () => tripMenu(), 'trip-cover': () => setCover('cover-pick'),
  recon: async () => { const { calc } = await S.store.compute(S.tripId); await alertDlg(calc.reconciled ? 'Member balances, cash in hand and Cash + UPI + Bank all agree.' : calc.problems.join('\n'), calc.reconciled ? 'Reconciled' : 'Not reconciled'); },
  categories: () => categoriesSheet(),
  'test-voice': () => sayText((S.prefs.speechLang || 'en') === 'ml' ? 'നമസ്കാരം. ട്രിപ്പ് സ്പ്ലിറ്റർ മലയാളത്തിൽ സംസാരിക്കും.' : 'Hello. Trip Splitter will read out who should pay.'),
  'toggle-archived': () => { S.showArchived = !S.showArchived; render(); },
  recurring: () => recurringSheet(),
  'tips-reset': async () => { S.prefs = { ...S.prefs, tipsSeen: [], tipsOff: false }; await S.store.setSetting('prefs', S.prefs); await render(); toast('Tips will show again'); }
};

document.addEventListener('click', async e => {
  if (e.target.closest('.sheet,.dlg,.viewer')) return; // handled by overlays
  const t = e.target.closest('[data-speak],[data-tipok],[data-tipmore],[data-bview],[data-brearrange],[data-htrip],[data-mstate],[data-act],[data-open],[data-tab],[data-exp],[data-adv],[data-mem],[data-settle],[data-stmt],[data-remind],[data-reverse],[data-report]');
  if (!t) return;
  try {
    const d = t.dataset;
    if (d.speak) { await speakTrip(d.speak); return; }
    if (d.tipok) { S.prefs = { ...S.prefs, tipsSeen: [...new Set([...(S.prefs.tipsSeen || []), d.tipok])] }; await S.store.setSetting('prefs', S.prefs); await render(); return; }
    if (d.tipmore) { tipsSheet(d.tipmore); return; }
    if (d.bview) { S.prefs = { ...S.prefs, balanceView: d.bview }; await S.store.setSetting('prefs', S.prefs); await render(); return; }
    if (d.brearrange) { rearrange(d.brearrange); drawBubbles(); return; }
    if (d.htrip) { S.homeTrip = d.htrip; await render(); return; }
    if (d.mstate) { await memberSheet(d.trip || S.tripId, d.mstate); return; }
    if (d.act) { if (acts[d.act]) await acts[d.act](); else if (d.act.startsWith('bk-') || d.act === 'legacy-file') await backupAction(d.act); }
    else if (d.open) { S.view = 'trip'; S.tripId = d.open; S.tab = d.go || 'summary'; S.filters = { cat: '', payer: '', q: '' }; await render(); main().scrollTop = 0; }
    else if (d.tab) { S.tab = d.tab; S.filters = { cat: '', payer: '', q: '' }; await render(); main().scrollTop = 0; if (d.tab === 'reports') ratesList(); }
    else if (d.exp) await expenseForm(S.tripId, d.exp);
    else if (d.adv) await advanceForm(S.tripId, d.adv);
    else if (d.mem) await memberForm(S.tripId, d.mem);
    else if (d.settle) await settlementForm(d.trip || S.tripId, d.settle);
    else if (d.stmt) await openReport('statement', { memberId: d.stmt });
    else if (d.report) await openReport(d.report);
    else if (d.remind) { const { snap, calc } = await S.store.compute(S.tripId); if ((await shareText('Payment reminder', shareTexts(snap, calc).reminder(d.remind))) === 'copied') toast('Copied'); }
    else if (d.reverse) {
      const s = S.last.snap.settlements.find(x => x.id === d.reverse);
      if (await confirmDlg(`Reverse the ${money(s.amount_minor, S.last.snap.trip.base_currency_code)} entry for ${s.member_name} on ${dmy(s.date)}? A reversing entry is added; the original stays in the history.`, { ok: 'Reverse', danger: true })) { await S.store.reverseSettlement(s.id, { note: 'Reversed: entered by mistake' }); await render(); toast('Entry reversed'); }
    }
  } catch (ex) { console.error(ex); await alertDlg(ex.message || String(ex), 'Could not complete'); }
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.item[tabindex],.tx[tabindex]')) { e.preventDefault(); e.target.click(); } else if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('.bub')) { e.preventDefault(); e.target.closest('.bub').dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
document.addEventListener('change', async e => {
  const id = e.target.id;
  if (id === 'f-cat') { S.filters.cat = e.target.value; render(); } else if (id === 'f-payer') { S.filters.payer = e.target.value; render(); }
  else if (['bk-en', 'bk-hour', 'bk-keep'].includes(id)) await saveAutoSettings().catch(ex => alertDlg(ex.message));
  else if (id === 'pref-speech') { S.prefs = { ...S.prefs, speechLang: e.target.value }; await S.store.setSetting('prefs', S.prefs); toast(e.target.value === 'ml' ? 'Malayalam voice selected' : 'English voice selected'); }
  else if (id === 'pref-calc') { S.prefs = { ...S.prefs, calcOff: !e.target.checked }; await S.store.setSetting('prefs', S.prefs); toast(e.target.checked ? 'Calculator keypad on' : 'Phone keyboard for amounts'); }
  else if (id === 'pref-tips') { S.prefs = { ...S.prefs, tipsOff: !e.target.checked }; await S.store.setSetting('prefs', S.prefs); toast(e.target.checked ? 'Tips on' : 'Tips off'); }
  else if (id === 'pref-style' || id === 'pref-locale') { S.prefs = { ...S.prefs, style: $('#pref-style').value, locale: $('#pref-locale').value }; await S.store.setSetting('prefs', S.prefs); toast('Display saved'); }
});

// Android back button: close the top sheet, then go up a level, then leave the app.
App.addListener?.('backButton', async () => {
  if (closeTop()) return;
  if (S.view === 'trip' || S.view === 'settings') { acts.home(); return; }
  if (S.view === 'home') { S.view = 'start'; render(); return; }
  App.minimizeApp?.();
});

// ------------------------------------------------------------------ start
async function boot() {
  try {
    await S.openDb();
    await initPhotos();
    S.prefs = { ...S.prefs, ...(await S.store.getSetting('prefs', {})) };
    await render();
    if (isNative) { await backupSettings(); await syncBackupLog().catch(() => {}); }
    if (!isNative && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('./sw.js').catch(e => console.warn('offline mode unavailable', e));
    if (!isNative) {
      let rs = null; try { rs = sessionStorage.getItem('ts.restored'); sessionStorage.removeItem('ts.restored'); } catch { /* none */ }
      if (rs) await alertDlg(`Backup restored.${rs !== '-' ? `\n\nYour previous data was saved first as ${rs} (Backup → Backups in app storage).` : ''}`, 'Restore complete');
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') catchUpRecurring(); });
    }
    await checkLegacyStorage().catch(e => console.warn(e));
    await catchUpRecurring();
    App.addListener?.('resume', () => catchUpRecurring());
    App.addListener?.('appUrlOpen', e => handleLink(e?.url));
    try { const l = await App.getLaunchUrl?.(); handleLink(l?.url); } catch { /* none */ }
    if (!isNative && location.hash === '#quick') handleLink('quick-expense'); // browser preview of the widget button
  } catch (e) {
    console.error(e);
    main().innerHTML = `<div class="warn"><b>The database could not be opened.</b><br>${esc(e.message || e)}</div>
      <p>Your data has not been deleted. You can try again, or restore your latest backup.</p>
      <div class="acts"><button class="btn pri" id="retry">Try again</button>${isNative ? '<button class="btn" id="rescue">Restore from backup file</button>' : ''}</div>`;
    $('#retry').onclick = () => location.reload();
    const r = $('#rescue'); if (r) r.onclick = async () => {
      try {
        const p = await TripNative.pickBackupFile({ maxSchema: SCHEMA_VERSION });
        if (!p.valid) { alertDlg((p.errors || []).join('\n'), 'Backup not usable'); return; }
        if (!(await confirmDlg('Restore this backup? The current (damaged) data is kept as a safety copy if it can be read.', { ok: 'Restore', danger: true }))) return;
        await S.closeDb(); await TripNative.restoreBackup({ token: p.token, maxSchema: SCHEMA_VERSION }); location.reload();
      } catch (ex) { alertDlg(ex.message || String(ex)); }
    };
  }
}
boot();
