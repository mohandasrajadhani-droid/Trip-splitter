// Entry forms: trip, currency picker, expense (large), advance, settlement, member, people import, exchange rate.
import { S, money, dmy } from './ctx.js';
import { esc, $, $$, sheet, confirmDlg, alertDlg, toast, todayIso, overlays } from './ui.js';
import { toMinor, minorToDecimal, parseRate, convertMinor, allocate, parseUnits } from '../core/money.js';
import { getCurrency, searchCurrencies, curOf } from '../core/currency.js';
import { captureReceipt, receiptSrc, deleteReceiptFiles, shareReceipt, pickContact, canPickContact, pickFile, photoUrl, savePhotoBase64, captureMemberPhoto, deletePhotoFiles } from '../platform/platform.js';
import { parseVcf, chatTextFromBytes, peopleFromText } from '../core/importers.js';
import { tipsSheet } from './tips.js';
import { attachCalc } from './calcpad.js';
import { amountText } from '../core/calc.js';

const st = () => S.store;
const curLabel = c => `${c.code} · ${c.name} (${c.symbol}, ${c.digits} decimals)`;
const seg = (name, opts, val) => `<div class="seg" role="radiogroup">${opts.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${v === val ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
const radio = (el, name) => $(`input[name="${name}"]:checked`, el)?.value;

// ------------------------------------------------------------------ currency picker
export function pickCurrency(current, title = 'Choose currency') {
  return new Promise(resolve => {
    let chosen = null;
    const h = sheet({
      title, body: `<label class="f">Search by currency, code or country<input id="cq" class="inp" placeholder="e.g. dirham, AED, Thailand, yen" autocomplete="off" autofocus></label><div class="list picklist" id="cl"></div>`,
      onMount(el) {
        const draw = () => {
          const L = searchCurrencies($('#cq', el).value, 80);
          $('#cl', el).innerHTML = L.map(c => `<div class="item" data-c="${c.code}" role="button" tabindex="0"><span class="code">${c.code}</span><span><b>${esc(c.name)}</b><small style="display:block">${esc(c.countries.slice(0, 3).join(', '))}${c.countries.length > 3 ? '…' : ''}</small></span><span class="num">${esc(c.symbol)}<small style="display:block">${c.digits} dec</small></span></div>`).join('') || '<p class="empty">No currency matches.</p>';
        };
        $('#cq', el).addEventListener('input', draw); draw();
        $('#cl', el).addEventListener('click', e => { const it = e.target.closest('[data-c]'); if (it) { chosen = it.dataset.c; h.close(); } });
      },
      onClose: () => resolve(chosen)
    });
  });
}

// ------------------------------------------------------------------ trip
export async function tripForm(tripId) {
  const t = tripId ? await st().getTrip(tripId) : null;
  let cur = getCurrency(t?.base_currency_code || (await st().getSetting('last_currency', 'INR')));
  let locked = false;
  if (t) { const { snap } = await st().compute(tripId); locked = snap.advances.length + snap.expenses.length + snap.settlements.length > 0; }
  const h = sheet({
    title: t ? 'Edit trip' : 'New trip',
    body: `<label class="f">Trip name<input name="name" value="${esc(t?.name || '')}" placeholder="e.g. Goa holiday, Dubai family trip" autofocus></label>
      <label class="f">Trip currency<button type="button" class="inp" id="curb" style="text-align:left"${locked ? ' disabled' : ''}></button></label>
      <p class="hint">${locked ? 'The currency is locked because this trip already has money entries. Foreign-currency expenses can still be added with an exchange rate.' : 'All balances and settlements of this trip use this currency.'}</p>
      <div class="two"><label class="f">Start date<input type="date" name="start" value="${esc(t?.start_date || todayIso())}"></label><label class="f">End date<input type="date" name="end" value="${esc(t?.end_date || '')}"></label></div>
      <label class="f">Description<textarea name="description">${esc(t?.description || '')}</textarea></label>
      ${t ? `<label class="f">Status<select name="status">${[['active', 'Active'], ['completed', 'Completed'], ['archived', 'Archived']].map(([v, l]) => `<option value="${v}"${t.status === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : `<label class="f">Your name (organiser)<input name="org" value="Me"></label>`}`,
    onMount(el) {
      const show = () => { $('#curb', el).textContent = curLabel(cur); };
      show();
      $('#curb', el).addEventListener('click', async () => { const c = await pickCurrency(cur.code); if (c) { cur = getCurrency(c); show(); } });
    },
    actions: [
      ...(t ? [{ label: 'Delete', cls: 'danger', onClick: async h => {
        if (!(await confirmDlg(`Delete “${t.name}” with all its members, advances, expenses, settlements and receipts? This cannot be undone.\n\nTake a backup first if you may need it.`, { ok: 'Delete trip', danger: true }))) return;
        const files = await st().deleteTrip(tripId); await deleteReceiptFiles(files); await deletePhotoFiles(files.photos); h.close(); S.view = 'home'; S.tripId = null; await S.refresh(); toast('Trip deleted');
      } }] : []),
      { label: 'Save', cls: 'pri', onClick: async h => {
        const v = n => $(`[name="${n}"]`, h.el)?.value;
        if (t) await st().updateTrip(tripId, { name: v('name'), description: v('description'), start_date: v('start'), end_date: v('end'), status: v('status'), currency: cur.code });
        else {
          const id = await st().createTrip({ name: v('name'), description: v('description'), start_date: v('start'), end_date: v('end'), currency: cur.code, organiser_name: v('org') });
          await st().setSetting('last_currency', cur.code); S.view = 'trip'; S.tripId = id; S.tab = 'members';
        }
        h.close(); await S.refresh(); toast(t ? 'Trip saved' : 'Trip created. Add the members next.');
      } }
    ]
  });
  return h;
}

// ------------------------------------------------------------------ expense (large entry screen)
/** Check the split in the expense form: per-member shares, a total line, and whether it is ready to save. */
function splitCheck(el, mode, conv, inc, base) {
  const val = (id, cls) => $(`.srow[data-id="${id}"] .${cls}`, el)?.value.trim() || '';
  const out = { ok: false, pending: false, text: '', error: '', shares: {} };
  if (!inc.length) return { ...out, text: 'Nobody ticked', error: 'Tick at least one member to share this expense.' };
  if (!conv) return { ...out, pending: true, text: '—', error: 'Enter the amount.' };
  const tot = money(conv, base.code, 'symbol');
  try {
    if (mode === 'equal') { allocate(conv, inc.map(() => 1)).forEach((v, i) => (out.shares[inc[i]] = v)); return { ...out, ok: true, text: `${tot} ✓` }; }
    if (mode === 'units') {
      const w = inc.map(id => parseUnits(val(id, 'u') || '0'));
      if (w.some(x => x === null)) return { ...out, text: 'Check shares', error: 'Shares must be numbers like 1, 0.5 or 2.' };
      if (!w.some(x => x > 0)) return { ...out, text: 'No shares yet', error: 'Give at least one ticked member a share above zero.' };
      allocate(conv, w).forEach((v, i) => (out.shares[inc[i]] = v)); return { ...out, ok: true, text: `${tot} ✓` };
    }
    if (mode === 'percent') {
      const w = inc.map(id => parseUnits(val(id, 'p') || '0'));
      if (w.some(x => x === null)) return { ...out, text: 'Check %', error: 'Percentages must be numbers like 25 or 33.33.' };
      const sum = w.reduce((a, b) => a + b, 0), pct = n => `${Number((n / 10000).toFixed(4))}%`;
      if (sum === 1000000) allocate(conv, w).forEach((v, i) => (out.shares[inc[i]] = v));
      else inc.forEach((id, i) => (out.shares[id] = Math.round(conv * w[i] / 1000000)));
      if (sum === 1000000) return { ...out, ok: true, text: `100% · ${tot} ✓` };
      const d = 1000000 - sum;
      return { ...out, text: `${pct(sum)} · ${d > 0 ? pct(d) + ' left' : pct(-d) + ' too much'}`, error: `Percentages add up to ${pct(sum)}. They must add up to exactly 100%.` };
    }
    let s = 0; inc.forEach(id => { const v = toMinor(val(id, 'x') || '0', base.digits); out.shares[id] = v ?? 0; s += v ?? 0; });
    if (inc.some(id => toMinor(val(id, 'x') || '0', base.digits) === null)) return { ...out, text: 'Check amounts', error: 'Check the custom amounts.' };
    if (s === conv) return { ...out, ok: true, text: `${money(s, base.code, 'symbol')} of ${tot} ✓` };
    const d = conv - s;
    return { ...out, text: `${money(s, base.code, 'symbol')} of ${tot} · ${money(Math.abs(d), base.code, 'symbol')} ${d > 0 ? 'left' : 'too much'}`, error: `Custom amounts add up to ${money(s, base.code)}, but the bill is ${tot}. ${d > 0 ? 'Assign' : 'Remove'} ${money(Math.abs(d), base.code)}.` };
  } catch { return { ...out, text: '—', error: 'Check the split.' }; }
}

export async function expenseForm(tripId, expenseId) {
  const { snap } = await st().compute(tripId);
  const trip = snap.trip, base = getCurrency(trip.base_currency_code), members = snap.members;
  const cats = await st().listCategories(), rates = await st().listRates(tripId);
  const ex = expenseId ? snap.expenses.find(e => e.id === expenseId) : null;
  const receipts = expenseId ? await st().listReceipts(expenseId) : [];
  const pending = []; let saved = false;
  const series = ex?.recurring_id ? await st().getRecurring(ex.recurring_id) : null;
  const last = await st().getSetting('last_expense_' + tripId, {});
  const f = {
    oc: getCurrency(ex?.original_currency_code || last.currency || base.code) || base,
    rate: ex?.exchange_rate || '', rateDate: ex?.exchange_rate_date || todayIso(), source: ex?.exchange_rate_source || 'manual',
    inc: new Set(ex ? ex.shares.map(s => s.member_id) : members.map(m => m.id))
  };
  if (!ex && f.oc.code !== base.code) { const lr = rates.find(r => r.from_code === f.oc.code); if (lr) { f.rate = lr.rate; f.rateDate = lr.rate_date; f.source = 'saved'; } }
  const unitsOf = {}, exactOf = {};
  for (const s of ex?.shares || []) { unitsOf[s.member_id] = s.units ?? '1'; if (s.exact_minor !== null && s.exact_minor !== undefined) exactOf[s.member_id] = minorToDecimal(s.exact_minor, base.digits); }
  const weighted = members.some(m => (m.default_units || '1') !== '1');
  if (!ex) for (const m of members) unitsOf[m.id] = m.default_units || '1';
  const kind0 = ex?.kind || 'expense', multi0 = !!ex?.payers?.length;
  const payAmt = {}; for (const p of ex?.payers || []) payAmt[p.payer_type === 'fund' ? 'fund' : p.member_id] = minorToDecimal(p.amount_minor, base.digits);
  const payModes = [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank']];
  const many = members.length > 12;
  // Percentage is stored as shares (units) that add up to 100, so an expense saved that way reopens as Percentage.
  const unitTotal = ex?.split_mode === 'units' ? ex.shares.reduce((a, x) => a + (parseUnits(x.units ?? '0') ?? 0), 0) : 0;
  const pctOf = {}; if (unitTotal === 1000000) for (const x of ex.shares) pctOf[x.member_id] = x.units;
  const sm0 = unitTotal === 1000000 ? 'percent' : ex?.split_mode || (weighted ? 'units' : 'equal');

  const h = sheet({
    title: ex ? (kind0 === 'income' ? 'Edit income' : 'Edit expense') : 'Add expense',
    body: `<label class="f" for="desc" style="margin-top:0">What was it for?</label><input id="desc" class="inp" value="${esc(ex?.description || '')}" placeholder="e.g. Breakfast at hotel" style="margin-bottom:12px">
      <div class="row" style="justify-content:space-between"><label class="f" for="amt" style="margin:0">Amount</label><button type="button" class="btn ghost" id="tipsb" style="min-height:40px">💡 Tips</button></div>
      <div class="amount-box"><input id="amt" inputmode="decimal" autocomplete="off" placeholder="0" value="${ex ? esc(minorToDecimal(ex.original_amount_minor, f.oc.digits)) : ''}" ${ex ? '' : 'autofocus'} aria-label="Amount"><button type="button" class="cur" id="ocb" aria-label="Expense currency"></button></div>
      <p class="hint" id="amth"></p>
      <div class="conv" id="fx" hidden>
        <label class="f" style="margin-bottom:8px"><span id="fxl"></span><input id="rate" inputmode="decimal" class="inp" autocomplete="off" value="${esc(f.rate)}"></label>
        <div id="fxsaved" class="row" style="margin-bottom:10px"></div>
        <label class="f">Rate date<input type="date" id="rdate" value="${esc(f.rateDate)}"></label>
        <p style="font-size:20px;font-weight:800;margin:4px 0" id="fxres"></p>
        <label class="chk"><input type="checkbox" id="rok"${ex && ex.original_currency_code !== base.code ? ' checked' : ''}> <span id="rokl">I confirm this exchange rate</span></label>
      </div>
      <div class="f" style="margin:6px 0 0">Split method</div>${seg('sm', [['equal', 'Equal'], ['exact', 'Custom'], ['percent', 'Percentage'], ['units', 'Shares']], sm0).replace('class="seg"', 'class="seg chips"')}
      ${!ex && weighted ? '<p class="hint" style="margin-top:-6px">Using each member’s default share (set in Members). Choose Equal to ignore them.</p>' : ''}
      <label class="f"><span id="payl">Paid by</span><select id="payer"><option value="fund">Common fund</option>${members.map(m => `<option value="${m.id}"${!multi0 && ex?.paid_by_member_id === m.id ? ' selected' : ''}>${esc(m.name)} — own money</option>`).join('')}<option value="multi"${multi0 ? ' selected' : ''}>Several people…</option></select></label>
      <div id="payers" class="card" hidden><div class="lab" style="margin-bottom:6px">How much did each one pay? (${base.code})</div>
        ${[{ id: 'fund', name: 'Common fund' }, ...members].map(m => `<label class="prow"><span>${esc(m.name)}</span><input class="n py" data-py="${m.id}" inputmode="decimal" placeholder="0" value="${esc(payAmt[m.id] || '')}" aria-label="Paid by ${esc(m.name)}"></label>`).join('')}
        <p id="pymsg" style="font-weight:700;margin:8px 0 0"></p></div>
      <div class="f" style="margin-bottom:0">Payment mode</div><div id="pmw">${seg('pm', payModes, ex?.payment_mode || last.mode || 'cash')}</div>
      <div class="row" style="margin:6px 0 6px"><span class="f grow" style="margin:0">Split between</span><button type="button" class="btn ghost" id="all">All</button><button type="button" class="btn ghost" id="none">None</button></div>
      ${many ? '<input id="mq" class="inp" placeholder="Find member" style="margin:0 0 6px;min-height:52px">' : ''}
      <div id="rows">${members.map(m => `<label class="srow" data-id="${m.id}" data-n="${esc(m.name.toLowerCase())}"><input type="checkbox" value="${m.id}"${f.inc.has(m.id) ? ' checked' : ''}><span>${esc(m.name)}</span>
        <span class="mu"><input class="n u" inputmode="decimal" value="${esc(unitsOf[m.id] ?? '1')}" aria-label="Shares for ${esc(m.name)}"><input class="n x" inputmode="decimal" value="${esc(exactOf[m.id] ?? '')}" placeholder="0" aria-label="Amount for ${esc(m.name)}"><span class="pw"><input class="n p" inputmode="decimal" value="${esc(pctOf[m.id] ?? '')}" placeholder="0" aria-label="Percent for ${esc(m.name)}"><i>%</i></span></span><output></output></label>`).join('')}</div>
      <div class="stot" id="stot" aria-live="polite"><span id="stotl">Total</span><b id="stotv"></b></div>
      <p class="hint" id="smsg" style="margin:4px 0 0"></p>
      <h2 class="optional">Optional details</h2>
      <div class="two"><label class="f">Category<select id="cat">${cats.map(c => `<option value="${c.id}"${(ex?.category_id || last.cat || 'cat-food') === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="__new">+ New category…</option><option value="__manage">✎ Edit categories…</option></select></label>
        <label class="f">Date<input type="date" id="date" value="${esc(ex?.date || todayIso())}"></label></div>
      <label class="f">Notes<textarea id="notes" placeholder="Anything to remember about this bill">${esc(ex?.notes || '')}</textarea></label>
      <div class="f" style="margin-bottom:6px">Receipt</div><div class="thumbs" id="thumbs"></div>
      <div class="row"><button type="button" class="btn grow" id="cam">Take photo</button><button type="button" class="btn grow" id="gal">Choose photo</button></div>
      <details${ex?.reference || kind0 === 'income' ? ' open' : ''} style="margin-top:12px"><summary style="min-height:44px;font-weight:600">More: reference, income, repeat</summary>
        <label class="f">Transaction reference<input id="ref" value="${esc(ex?.reference || '')}" placeholder="UPI / bill number"></label>
        <div class="f" style="margin-bottom:0">Type</div><div id="kindw">${seg('kind', [['expense', 'Expense (money spent)'], ['income', 'Income (money received)']], kind0)}</div>
        <div class="f" style="margin-bottom:0">Repeat</div><div id="rep"></div>
      </details>`,
    onMount(el, hs) {
      const g = id => $('#' + id, el);
      const pmSeg = () => {
        const member = !['fund', 'multi'].includes(g('payer').value), modes = member ? [...payModes, ['card', 'Card'], ['other', 'Other']] : payModes;
        const cur = radio(el, 'pm') || 'cash';
        g('pmw').innerHTML = seg('pm', modes, modes.some(m => m[0] === cur) ? cur : 'cash');
      };
      const showCur = () => {
        g('ocb').textContent = f.oc.code;
        const foreign = f.oc.code !== base.code;
        g('fx').hidden = !foreign;
        g('amth').textContent = foreign ? `${f.oc.name} — converted to ${base.code} for the trip` : `${base.name}`;
        if (foreign) {
          g('fxl').textContent = `Exchange rate: ${base.code} for 1 ${f.oc.code}`;
          const saved = rates.filter(r => r.from_code === f.oc.code).slice(0, 4);
          g('fxsaved').innerHTML = saved.length ? '<span class="lab">Saved:</span>' + saved.map(r => `<button type="button" class="btn ghost" style="min-height:44px" data-rate="${esc(r.rate)}" data-rd="${r.rate_date}">${esc(r.rate)} · ${dmy(r.rate_date)}</button>`).join('') : '<span class="hint" style="margin:0">No saved rate yet for this currency.</span>';
        }
      };
      const read = () => {
        const amt = toMinor(amountText(g('amt').value, f.oc.digits), f.oc.digits), mode = radio(el, 'sm');
        let conv = null;
        if (amt && f.oc.code !== base.code) { const r = parseRate(g('rate').value); conv = r ? convertMinor(amt, f.oc.digits, r, base.digits) : null; }
        else conv = amt;
        return { amt, mode, conv };
      };
      const update = () => {
        const kind = radio(el, 'kind') || 'expense', isInc = kind === 'income';
        g('payl').textContent = isInc ? 'Received by' : 'Paid by';
        const mo = g('payer').querySelector('option[value=multi]'); mo.hidden = isInc; if (isInc && g('payer').value === 'multi') g('payer').value = 'fund';
        $('h1', el.closest('.sheet') || el).textContent = ex ? (isInc ? 'Edit income' : 'Edit expense') : (isInc ? 'Add income' : 'Add expense');
        g('payers').hidden = g('payer').value !== 'multi';
        if (g('payer').value === 'multi') {
          const tot = toMinor(amountText(g('amt').value, f.oc.digits), f.oc.digits) || 0, sum = $$('.py', el).reduce((a, i) => a + (toMinor(i.value || '0', base.digits) || 0), 0), d0 = tot - sum;
          g('pymsg').textContent = f.oc.code !== base.code ? `Several payers works with ${base.code} amounts only.` : d0 ? (d0 > 0 ? `${money(d0, base.code)} still to assign` : `${money(-d0, base.code)} too much`) : 'Amounts match the bill ✓';
        }
        const { amt, mode, conv } = read();
        $$('.srow', el).forEach(r => { r.className = 'srow m-' + mode + (r.querySelector('input[type=checkbox]').checked ? '' : ' off'); $('.u', r).hidden = mode !== 'units'; $('.x', r).hidden = mode !== 'exact'; $('.pw', r).hidden = mode !== 'percent'; $('.mu', r).hidden = mode === 'equal'; });
        if (f.oc.code !== base.code) {
          g('fxres').textContent = conv ? `= ${money(conv, base.code)}` : amt ? 'Enter the rate' : '';
          g('rokl').textContent = parseRate(g('rate').value) ? `I confirm 1 ${f.oc.code} = ${parseRate(g('rate').value).text} ${base.code}` : 'I confirm this exchange rate';
        }
        const inc = $$('#rows input[type=checkbox]:checked', el).map(c => c.value);
        const v = splitCheck(el, mode, conv, inc, base);
        g('smsg').textContent = `${inc.length} of ${members.length} sharing` + (mode === 'units' ? ' · shares like 1, 0.5 (child), 2 (couple)' : '');
        g('stotl').textContent = mode === 'percent' ? 'Total percentage' : 'Split total';
        g('stotv').textContent = v.text; g('stot').className = 'stot ' + (v.ok ? 'ok' : v.pending ? '' : 'bad');
        const shares = v.shares;
        $$('.srow', el).forEach(r => { const id = r.dataset.id; r.querySelector('output').textContent = inc.includes(id) ? (shares[id] !== undefined ? money(shares[id], base.code, 'symbol') : '—') : 'excluded'; });
      };
      const drawThumbs = async () => {
        const all = [...receipts.map(r => ({ ...r, saved: true })), ...pending.map(p => ({ ...p, saved: false }))];
        const srcs = await Promise.all(all.map(r => receiptSrc(r.file_name).catch(() => '')));
        g('thumbs').innerHTML = all.map((r, i) => `<figure><img src="${esc(srcs[i])}" alt="Receipt ${i + 1}" data-view="${i}"><button type="button" data-del="${i}" aria-label="Remove receipt">✕</button></figure>`).join('') || '<p class="hint" style="margin:0">No receipt attached.</p>';
        g('thumbs').onclick = async e => {
          const d = e.target.closest('[data-del]'), v = e.target.closest('[data-view]');
          if (v) viewImage(srcs[+v.dataset.view], all[+v.dataset.view].file_name);
          if (!d) return;
          const r = all[+d.dataset.del];
          if (!(await confirmDlg('Remove this receipt photo?', { ok: 'Remove', danger: true }))) return;
          if (r.saved) { await st().deleteReceipt(r.id); await deleteReceiptFiles([r.file_name]); receipts.splice(receipts.indexOf(receipts.find(x => x.id === r.id)), 1); }
          else { pending.splice(pending.indexOf(pending.find(x => x.file_name === r.file_name)), 1); await deleteReceiptFiles([r.file_name]); }
          drawThumbs();
        };
      };
      const addReceipt = async cam => { try { const r = await captureReceipt(cam); if (r) { pending.push(r); drawThumbs(); } } catch (e) { hs.err('Could not get the photo: ' + (e.message || e)); } };
      g('tipsb').onclick = () => tipsSheet('expenseForm');
      const FREQ = { daily: 'day', weekly: 'week', monthly: 'month' };
      if (series) {
        g('rep').innerHTML = `<div class="card" style="margin:0">🔁 Repeats every ${FREQ[series.frequency]}${series.end_date ? ' until ' + dmy(series.end_date) : ''}. ${series.active ? 'Next: ' + dmy(series.next_date) : 'Stopped' + (series.stop_reason ? ' (' + esc(series.stop_reason) + ')' : '')}.
          ${series.active ? '<div class="acts" style="margin-bottom:0"><button type="button" class="btn danger" id="repstop">Stop repeating</button></div>' : ''}<p class="hint" style="margin:8px 0 0">Changes here apply to this one expense only.</p></div>`;
        const b = g('repstop'); if (b) b.onclick = async () => { if (!(await confirmDlg('Stop adding this expense automatically? Expenses already added stay.', { ok: 'Stop repeating', danger: true }))) return; await st().stopRecurring(series.id); hs.close(); await S.refresh(); toast('Repeating stopped'); };
      } else {
        g('rep').innerHTML = `<label class="chk"><input type="checkbox" id="repon"> Repeat this expense automatically</label>
          <div id="repopts" hidden><div class="two"><label class="f">Every<select id="repf"><option value="daily">Day</option><option value="weekly">Week</option><option value="monthly">Month</option></select></label>
          <label class="f">Until<input type="date" id="repend" value="${esc(trip.end_date || '')}"></label></div>
          <p class="hint">For example driver bata or room rent per night. Copies are added on each date with the same amount, payer and split. Leave “Until” empty to keep repeating.</p></div>`;
        g('repon').onchange = e => { g('repopts').hidden = !e.target.checked; };
      }
      g('cam').onclick = () => addReceipt(true); g('gal').onclick = () => addReceipt(false);
      g('ocb').onclick = async () => { const c = await pickCurrency(f.oc.code, 'Expense currency'); if (c) { f.oc = getCurrency(c); const lr = rates.find(r => r.from_code === c); if (lr && !g('rate').value) { g('rate').value = lr.rate; g('rdate').value = lr.rate_date; f.source = 'saved'; } g('rok').checked = false; showCur(); update(); } };
      g('fxsaved').onclick = e => { const b = e.target.closest('[data-rate]'); if (!b) return; g('rate').value = b.dataset.rate; g('rdate').value = b.dataset.rd; f.source = 'saved'; g('rok').checked = false; update(); };
      g('rate').addEventListener('input', () => { f.source = 'manual'; g('rok').checked = false; });
      g('all').onclick = () => { $$('#rows input[type=checkbox]', el).forEach(c => { if (!c.closest('.srow').hidden) c.checked = true; }); update(); };
      g('none').onclick = () => { $$('#rows input[type=checkbox]', el).forEach(c => (c.checked = false)); update(); };
      if (many) g('mq').addEventListener('input', e => { const q = e.target.value.trim().toLowerCase(); $$('.srow', el).forEach(r => (r.hidden = !!q && !r.dataset.n.includes(q))); });
      let catPrev = g('cat').value;
      g('cat').addEventListener('change', async e => {
        if (e.target.value === '__manage') {
          await categoriesSheet();
          const fresh = await st().listCategories();
          const keep = fresh.some(c => c.id === catPrev) ? catPrev : 'cat-other';
          e.target.innerHTML = fresh.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('') + '<option value="__new">+ New category…</option><option value="__manage">✎ Edit categories…</option>';
          e.target.value = keep; return;
        }
        if (e.target.value !== '__new') { catPrev = e.target.value; return; }
        const name = await askText('New category', 'Category name');
        if (!name) { e.target.value = 'cat-other'; return; }
        const id = await st().addCategory(name); cats.push({ id, name });
        e.target.insertAdjacentHTML('afterbegin', `<option value="${id}">${esc(name)}</option>`); e.target.value = id; catPrev = id;
      });
      g('payer').addEventListener('change', () => { pmSeg(); update(); });
      const evenPct = () => { const inc = $$('#rows input[type=checkbox]:checked', el).map(c => c.value); if (!inc.length || inc.some(id => $(`.srow[data-id="${id}"] .p`, el).value.trim())) return;
        allocate(10000, inc.map(() => 1)).forEach((u, i) => { $(`.srow[data-id="${inc[i]}"] .p`, el).value = String(u / 100); }); };
      el.addEventListener('change', e => { if (e.target.name === 'sm' && e.target.value === 'percent') { evenPct(); update(); } });
      if (sm0 === 'percent' && !ex) evenPct();
      el.addEventListener('input', update); el.addEventListener('change', update);
      if (ex) g('payer').value = multi0 ? 'multi' : ex.paid_by_type === 'fund' ? 'fund' : ex.paid_by_member_id;
      pmSeg(); if (ex) { const r = $(`input[name=pm][value="${ex.payment_mode}"]`, el); if (r) r.checked = true; }
      attachCalc(g('amt'), () => f.oc.digits);
      showCur(); update(); drawThumbs();
      hs.collect = () => {
        const { amt, mode } = read();
        if (!amt) throw new Error(`Enter the amount (${f.oc.digits} decimal places for ${f.oc.code}).`);
        const inc = $$('#rows input[type=checkbox]:checked', el).map(c => c.value);
        const chk = splitCheck(el, mode, read().conv, inc, base);
        if (!chk.ok) throw new Error(chk.error || 'Check the split before saving.');
        const units = {}, exact = {};
        for (const id of inc) {
          units[id] = mode === 'percent' ? ($(`.srow[data-id="${id}"] .p`, el).value.trim() || '0') : ($(`.srow[data-id="${id}"] .u`, el).value.trim() || '1');
          if (mode === 'exact') { const v = toMinor($(`.srow[data-id="${id}"] .x`, el).value || '0', base.digits); if (v === null) throw new Error('Check the exact amounts.'); exact[id] = v; }
        }
        const payer = g('payer').value, kind = radio(el, 'kind') || 'expense';
        const payers = payer === 'multi' ? $$('.py', el).map(i => ({ id: i.dataset.py, v: toMinor(i.value || '0', base.digits) })).filter(x => x.v).map(x => x.id === 'fund' ? { type: 'fund', amount_minor: x.v } : { type: 'member', member_id: x.id, amount_minor: x.v }) : null;
        return { id: ex?.id, date: g('date').value, category_id: g('cat').value.startsWith('__') ? 'cat-other' : g('cat').value, description: g('desc').value.trim(),
          kind, payers, paid_by_type: payer === 'multi' ? 'multi' : payer === 'fund' ? 'fund' : 'member', paid_by_member_id: ['fund', 'multi'].includes(payer) ? null : payer, payment_mode: radio(el, 'pm') || 'cash',
          reference: g('ref').value.trim(), notes: g('notes').value.trim(), split_mode: mode === 'percent' ? 'units' : mode, included: inc, units, exact,
          original_amount_minor: amt, original_currency_code: f.oc.code, exchange_rate: g('rate').value.trim(), exchange_rate_date: g('rdate').value,
          exchange_rate_source: f.source, rate_approved: g('rok').checked,
          _repeat: g('repon')?.checked ? { frequency: g('repf').value, end_date: g('repend').value || null } : null };
      };
    },
    onClose: () => { if (!saved && pending.length) deleteReceiptFiles(pending.map(p => p.file_name)); },
    actions: [
      ...(ex ? [{ label: 'Delete', cls: 'danger', onClick: async h => {
        if (!(await confirmDlg(`Delete “${ex.description || ex.category_name}” (${money(ex.converted_amount_minor, base.code)})? Shares and receipts of this expense are removed too.`, { ok: 'Delete', danger: true }))) return;
        const files = await st().deleteExpense(ex.id); await deleteReceiptFiles(files); h.close(); await S.refresh(); toast('Expense deleted');
      } }] : []),
      { label: ex ? 'Save changes' : 'Save', cls: 'pri', onClick: async h => {
        const p = h.collect();
        if (!ex) {
          const dup = await st().findDuplicateExpense(tripId, p);
          if (dup.length && !(await confirmDlg(`An expense with the same date, amount and description already exists (${dmy(dup[0].date)}, ${money(dup[0].converted_amount_minor, base.code)}). Save this one as well?`, { ok: 'Save anyway' }))) return;
        }
        const rep = p._repeat; delete p._repeat;
        if (rep && rep.end_date && rep.end_date < p.date) throw new Error('“Until” is before the expense date.');
        const id = await st().saveExpense(tripId, p);
        for (const r of pending) await st().addReceipt(id, r);
        saved = true;
        if (rep) {
          await st().createRecurring(tripId, { template: p, frequency: rep.frequency, start_date: p.date, end_date: rep.end_date, first_expense_id: id });
          const added = await st().generateDue(todayIso());
          if (added.length) setTimeout(() => toast(`${added.length} earlier repeat${added.length > 1 ? 's' : ''} added up to today`), 900);
        }
        await st().setSetting('last_expense_' + tripId, { currency: p.original_currency_code, cat: p.category_id, mode: p.payment_mode });
        h.close(); await S.refresh(); toast(p.kind === 'income' ? (ex ? 'Income updated' : 'Income saved') : (ex ? 'Expense updated' : 'Expense saved'));
      } }
    ]
  });
  return h;
}

function viewImage(src, fileName) {
  const el = document.createElement('div'); el.className = 'viewer';
  el.innerHTML = `<img src="${esc(src)}" alt="Receipt"><div class="foot"><button class="btn" data-s>Share</button><button class="btn" data-c>Close</button></div>`;
  const h = { close() { el.remove(); const i = overlays.indexOf(h); if (i >= 0) overlays.splice(i, 1); } };
  el.querySelector('[data-c]').onclick = () => h.close();
  el.querySelector('[data-s]').onclick = () => shareReceipt(fileName).catch(e => toast(e.message));
  document.getElementById('layer').appendChild(el); overlays.push(h);
}

export function askText(title, label, value = '') {
  return new Promise(resolve => {
    let out = null;
    const h = sheet({ title, body: `<label class="f">${esc(label)}<input id="t" value="${esc(value)}" autofocus></label>`,
      actions: [{ label: 'OK', cls: 'pri', onClick: h => { out = $('#t', h.el).value.trim(); h.close(); } }], onClose: () => resolve(out) });
  });
}

// ------------------------------------------------------------------ advance
export async function advanceForm(tripId, advanceId) {
  const { snap } = await st().compute(tripId);
  const base = curOf(snap.trip.base_currency_code), members = snap.members;
  const a = advanceId ? snap.advances.find(x => x.id === advanceId) : null;
  const many = members.length > 12;
  sheet({
    title: a ? 'Edit advance' : 'Add advance',
    body: `<label class="f" for="amt">Amount ${a ? '' : 'per member'} (${base.code})</label><div class="amount-box"><input id="amt" inputmode="decimal" value="${a ? esc(minorToDecimal(a.amount_minor, base.digits)) : ''}" placeholder="0" autofocus></div>
      ${a ? `<label class="f">Received from<select id="mid">${members.map(m => `<option value="${m.id}"${m.id === a.member_id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>`
        : `<div class="row"><span class="f grow" style="margin:0">Received from</span><button type="button" class="btn ghost" id="all">Select all</button></div>${many ? '<input id="mq" class="inp" placeholder="Find member">' : ''}
        <div id="who" class="list" style="margin-top:6px">${members.map(m => `<label class="chk" data-n="${esc(m.name.toLowerCase())}" style="border-bottom:1px solid var(--line)"><input type="checkbox" value="${m.id}"> ${esc(m.name)}</label>`).join('')}</div>`}
      <p id="tot" style="font-weight:700"></p>
      <div class="two"><label class="f">Date<input type="date" id="date" value="${esc(a?.date || todayIso())}"></label><label class="f">Reference<input id="ref" value="${esc(a?.reference || '')}" placeholder="UPI ref"></label></div>
      <div class="f" style="margin-bottom:0">Received by</div>${seg('pm', [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank']], a?.account_kind || 'cash')}
      <label class="f">Note<input id="note" value="${esc(a?.note || '')}" placeholder="e.g. Top-up"></label>`,
    onMount(el, h) {
      const upd = () => { if (a) return; const n = $$('#who input:checked', el).length, v = toMinor(amountText($('#amt', el).value, base.digits), base.digits) || 0; $('#tot', el).textContent = n ? `${n} member${n > 1 ? 's' : ''} × ${money(v, base.code)} = ${money(v * n, base.code)}` : 'Tick the members who paid this amount.'; };
      attachCalc($('#amt', el), () => base.digits);
      el.addEventListener('input', upd); el.addEventListener('change', upd); upd();
      if (!a) $('#all', el).onclick = () => { const boxes = $$('#who input', el).filter(c => !c.closest('label').hidden), all = boxes.every(c => c.checked); boxes.forEach(c => (c.checked = !all)); upd(); };
      if (many && !a) $('#mq', el).addEventListener('input', e => { const q = e.target.value.trim().toLowerCase(); $$('#who label', el).forEach(r => (r.hidden = !!q && !r.dataset.n.includes(q))); });
    },
    actions: [
      ...(a ? [{ label: 'Delete', cls: 'danger', onClick: async h => { if (!(await confirmDlg(`Delete this advance of ${money(a.amount_minor, base.code)} from ${a.member_name}?`, { ok: 'Delete', danger: true }))) return; await st().deleteAdvance(a.id); h.close(); await S.refresh(); toast('Advance deleted'); } }] : []),
      { label: 'Save', cls: 'pri', onClick: async h => {
        const el = h.el, amount = toMinor(amountText($('#amt', el).value, base.digits), base.digits);
        if (!amount || amount <= 0) throw new Error(`Enter an amount above zero (${base.digits} decimals for ${base.code}).`);
        const ids = a ? [$('#mid', el).value] : $$('#who input:checked', el).map(c => c.value);
        if (!ids.length) throw new Error('Tick at least one member.');
        const date = $('#date', el).value;
        const dups = []; for (const id of ids) if ((await st().findDuplicateAdvance(tripId, id, amount, date, a?.id)).length) dups.push(members.find(m => m.id === id).name);
        if (dups.length && !(await confirmDlg(`An advance of the same amount on the same date already exists for: ${dups.join(', ')}. Add again?`, { ok: 'Add anyway' }))) return;
        await st().saveAdvance(tripId, { id: a?.id, member_id: ids[0], member_ids: ids, amount_minor: amount, date, mode: radio(el, 'pm'), reference: $('#ref', el).value.trim(), note: $('#note', el).value.trim() });
        h.close(); await S.refresh(); toast(ids.length > 1 ? `${ids.length} advances saved` : 'Advance saved');
      } }
    ]
  });
}

// ------------------------------------------------------------------ settlement
export async function settlementForm(tripId, memberId) {
  const { snap, calc } = await st().compute(tripId);
  const base = curOf(snap.trip.base_currency_code), m = calc.members.find(x => x.id === memberId), org = snap.members.find(x => x.is_organiser);
  const dir0 = m.balance > 0 ? 'organiser_to_member' : 'member_to_organiser', full = Math.abs(m.balance);
  sheet({
    title: 'Record settlement',
    body: `<p style="font-size:19px"><b>${esc(m.name)}</b>: ${m.balance < 0 ? `owes <b class="neg">${money(-m.balance, base.code)}</b>` : m.balance > 0 ? `is owed <b class="pos">${money(m.balance, base.code)}</b>` : 'is settled'}</p>
      ${seg('dir', [['member_to_organiser', `${m.name} pays ${org?.name || 'organiser'}`], ['organiser_to_member', `Refund to ${m.name}`]], dir0)}
      <label class="f" for="amt">Amount (${base.code})</label><div class="amount-box"><input id="amt" inputmode="decimal" value="${full ? esc(minorToDecimal(full, base.digits)) : ''}" autofocus></div>
      <p class="hint" id="kind"></p>
      <div class="two"><label class="f">Date<input type="date" id="date" value="${todayIso()}"></label><label class="f">Reference<input id="ref" placeholder="UPI / receipt no."></label></div>
      <div class="f" style="margin-bottom:0">Mode</div>${seg('pm', [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank']], 'upi')}
      <label class="f">Note<input id="note"></label>`,
    onMount(el) {
      const upd = () => { const v = toMinor(amountText($('#amt', el).value, base.digits), base.digits) || 0, d = radio(el, 'dir'); const due = d === dir0 ? full : 0;
        $('#kind', el).textContent = !v ? '' : v === due ? 'Full settlement' : v < due ? `Part payment — ${money(due - v, base.code)} will remain` : `More than the balance by ${money(v - due, base.code)}`; };
      attachCalc($('#amt', el), () => base.digits);
      el.addEventListener('input', upd); el.addEventListener('change', upd); upd();
    },
    actions: [{ label: 'Save', cls: 'pri', onClick: async h => {
      const el = h.el, amount = toMinor(amountText($('#amt', el).value, base.digits), base.digits), d = radio(el, 'dir');
      if (!amount || amount <= 0) throw new Error('Enter an amount above zero.');
      const due = d === dir0 ? full : 0;
      if (amount > due && !(await confirmDlg(`This is ${money(amount - due, base.code)} more than the current balance. ${d === 'member_to_organiser' ? `${m.name} will then be owed a refund.` : `${m.name} will then owe money.`} Save anyway?`, { ok: 'Save anyway' }))) return;
      await st().addSettlement(tripId, { member_id: memberId, direction: d, amount_minor: amount, date: $('#date', el).value, mode: radio(el, 'pm'), reference: $('#ref', el).value.trim(), note: $('#note', el).value.trim() });
      h.close(); await S.refresh(); toast('Settlement recorded');
    } }]
  });
}

// ------------------------------------------------------------------ member
export async function memberForm(tripId, memberId) {
  const m = memberId ? (await st().listMembers(tripId)).find(x => x.id === memberId) : null;
  let photo = m?.photo_file || '', changed = false, fresh = [];  // fresh = files created in this form
  const avatarHtml = name => { const u = photoUrl(photo); return u ? `<span class="av av-img"><img src="${esc(u)}" alt="Photo"></span>` : `<span class="av" style="--h:${[...String(name || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)}">${esc(String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?')}</span>`; };
  sheet({
    title: m ? 'Edit member' : 'Add member',
    body: `<div class="mphoto"><span id="pv"></span><div class="row" style="flex:1"><button type="button" class="btn" id="ptake">Take photo</button><button type="button" class="btn" id="pchoose">Choose photo</button><button type="button" class="btn ghost" id="prm" hidden>Remove</button></div></div>
      <label class="f">Name<input id="name" value="${esc(m?.name || '')}" autofocus></label>
      <label class="f">Mobile number<input id="phone" type="tel" inputmode="tel" value="${esc(m?.phone || '')}"></label>
      ${canPickContact && !m ? '<button type="button" class="btn big" id="pc">Pick from phone contacts</button><p class="hint" style="margin-top:6px">Opens your contacts app. The contact’s photo is copied too when your phone allows it.</p>' : ''}
      <label class="f">Default share<input id="du" inputmode="decimal" value="${esc(m?.default_units || '1')}"></label>
      <p class="hint">Used for every new expense: 1 = one person, 0.5 = child, 2 = couple, 3 = family of three.</p>
      <label class="chk"><input type="checkbox" id="org"${m?.is_organiser ? ' checked' : ''}> Organiser (holds the common fund)</label>
      <label class="f">Notes<input id="notes" value="${esc(m?.notes || '')}"></label>`,
    onMount(el, hs) {
      const draw = () => { $('#pv', el).innerHTML = avatarHtml($('#name', el).value || m?.name); $('#prm', el).hidden = !photo; };
      const setPhoto = f => { if (f) { photo = f; fresh.push(f); changed = true; draw(); } };
      $('#name', el).addEventListener('input', draw);
      $('#ptake', el).onclick = async () => { try { setPhoto(await captureMemberPhoto(true)); } catch (e) { hs.err('Could not get the photo: ' + e.message); } };
      $('#pchoose', el).onclick = async () => { try { setPhoto(await captureMemberPhoto(false)); } catch (e) { hs.err('Could not get the photo: ' + e.message); } };
      $('#prm', el).onclick = () => { photo = ''; changed = true; draw(); };
      const b = $('#pc', el); if (b) b.onclick = async () => { const c = await pickContact(); if (c) { $('#name', el).value = c.name; $('#phone', el).value = c.phone; if (c.photo) setPhoto(await savePhotoBase64(c.photo)); draw(); } };
      hs.saved = false; draw();
    },
    onClose() { /* delete photos taken here but not saved */ },
    actions: [
      ...(m ? [{ label: 'Remove', cls: 'danger', onClick: async h => { if (!(await confirmDlg(`Remove ${m.name} from this trip?`, { ok: 'Remove', danger: true }))) return; const f = await st().deleteMember(m.id); await deletePhotoFiles([f, ...fresh]); h.close(); await S.refresh(); toast('Member removed'); } }] : []),
      { label: 'Save', cls: 'pri', onClick: async h => {
        const el = h.el, v = { name: $('#name', el).value, phone: $('#phone', el).value, is_organiser: $('#org', el).checked, notes: $('#notes', el).value, default_units: $('#du', el).value.trim() || '1' };
        const id = m ? (await st().updateMember(m.id, v), m.id) : await st().addMember(tripId, v);
        if (changed) { const old = await st().setMemberPhoto(id, photo); await deletePhotoFiles([old, ...fresh.filter(f => f !== photo)].filter(Boolean)); }
        h.close(); await S.refresh(); toast(m ? 'Member saved' : 'Member added');
      } }
    ]
  });
}

/** Add several contacts one after another with the system picker. */
export async function addFromContacts(tripId) {
  const got = [];
  while (true) {
    const c = await pickContact(); if (!c) break;
    got.push(c);
    if (!(await confirmDlg(`${c.name} (${c.phone}) picked. Pick another contact?`, { ok: 'Pick another', cancel: 'Done' }))) break;
  }
  if (got.length) await addPeople(tripId, got);
}

async function addPeople(tripId, list) {
  const r = await st().addMembersBulk(tripId, list);
  const withPhoto = list.filter(p => p.photo);
  if (withPhoto.length) {
    const ms = await st().listMembers(tripId);
    for (const p of withPhoto) { const mm = ms.find(x => r.added.includes(x.id) && x.name.toLowerCase() === String(p.name).trim().toLowerCase()); if (mm) await st().setMemberPhoto(mm.id, await savePhotoBase64(p.photo)); }
  }
  await S.refresh();
  if (r.skipped.length) await alertDlg(`${r.added.length} added.\nSkipped ${r.skipped.length}:\n` + r.skipped.slice(0, 15).map(s => `• ${s.name}: ${s.reason}`).join('\n') + (r.skipped.length > 15 ? '\n…' : ''), 'Members added');
  else toast(`${r.added.length} member${r.added.length === 1 ? '' : 's'} added`);
}

/** Choose people from a list (VCF, WhatsApp export, pasted text). */
export function choosePeople(tripId, list, source, preselect) {
  if (!list.length) { alertDlg(`No people found in the ${source}.`); return; }
  sheet({
    title: 'Choose members',
    body: `<p class="hint" style="margin:0 0 10px">${list.length} people found in the ${esc(source)}. Tick the people on this trip; anyone already added is skipped.</p>
      <div class="row"><input id="q" class="inp grow" placeholder="Search" style="margin:0"><button type="button" class="btn ghost" id="all">All / none</button></div>
      <div class="list" style="margin-top:8px">${list.map((c, i) => `<label class="chk" data-n="${esc(c.name.toLowerCase())}" style="border-bottom:1px solid var(--line);align-items:flex-start;padding:8px 0"><input type="checkbox" value="${i}"${preselect && !c.left ? ' checked' : ''}>
        <span class="grow">${esc(c.name)} <span class="mut">${c.phones?.length > 1 ? `· ${c.phones.length} numbers` : esc(c.phone && c.phone !== c.name ? c.phone : '')}${c.left ? ' · left the group' : ''}</span>
        ${c.phones?.length > 1 ? `<select class="inp" data-ph="${i}" style="margin-top:6px">${c.phones.map(p => `<option value="${esc(p.num)}">${esc(p.num)}${p.lab ? ' – ' + esc(p.lab) : ''}</option>`).join('')}</select>` : ''}</span></label>`).join('')}</div>`,
    onMount(el) {
      $('#q', el).addEventListener('input', e => { const q = e.target.value.trim().toLowerCase(); $$('.list label', el).forEach(r => (r.hidden = !!q && !r.dataset.n.includes(q))); });
      $('#all', el).onclick = () => { const b = $$('.list label:not([hidden]) input', el), all = b.every(c => c.checked); b.forEach(c => (c.checked = !all)); };
    },
    actions: [{ label: 'Add selected', cls: 'pri', onClick: async h => {
      const sel = $$('.list input:checked', h.el).map(c => { const i = +c.value, p = list[i]; return { name: p.name, phone: $(`[data-ph="${i}"]`, h.el)?.value || p.phone || '' }; });
      if (!sel.length) throw new Error('Tick at least one person.');
      h.close(); await addPeople(tripId, sel);
    } }]
  });
}

export async function importPeopleFile(tripId, kind) {
  const f = await pickFile(kind === 'vcf' ? '.vcf,text/vcard,text/x-vcard' : '.txt,.zip,text/plain,application/zip');
  if (!f) return;
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (kind === 'vcf') choosePeople(tripId, parseVcf(new TextDecoder().decode(bytes)), 'contacts file', false);
  else choosePeople(tripId, peopleFromText(chatTextFromBytes(bytes)), 'WhatsApp chat', true);
}

export function pastePeople(tripId) {
  sheet({ title: 'Paste names', body: `<label class="f">Names and numbers, one per line or separated by commas<textarea id="t" style="min-height:200px" placeholder="Anil 9847012345&#10;Biju&#10;+91 98950 11111" autofocus></textarea></label>`,
    actions: [{ label: 'Find people', cls: 'pri', onClick: h => { const t = $('#t', h.el).value; if (!t.trim()) throw new Error('Paste some names first.'); h.close(); choosePeople(tripId, peopleFromText(t), 'pasted text', true); } }] });
}

// ------------------------------------------------------------------ exchange rate
export async function rateForm(tripId) {
  const t = await st().getTrip(tripId); let c = null;
  sheet({
    title: 'Save exchange rate',
    body: `<label class="f">Currency<button type="button" class="inp" id="cb" style="text-align:left">Choose currency…</button></label>
      <label class="f"><span id="rl">Rate</span><input id="rate" inputmode="decimal" class="inp"></label>
      <label class="f">Rate date<input type="date" id="rd" value="${todayIso()}"></label><label class="f">Note<input id="note" placeholder="e.g. Airport exchange counter"></label>`,
    onMount(el) { $('#cb', el).onclick = async () => { const x = await pickCurrency(null, 'Foreign currency'); if (x && x !== t.base_currency_code) { c = x; $('#cb', el).textContent = curLabel(getCurrency(x)); $('#rl', el).textContent = `${t.base_currency_code} for 1 ${x}`; } }; },
    actions: [{ label: 'Save rate', cls: 'pri', onClick: async h => { if (!c) throw new Error('Choose the foreign currency.'); await st().saveRate(tripId, { from_code: c, rate: $('#rate', h.el).value, rate_date: $('#rd', h.el).value, note: $('#note', h.el).value }); h.close(); await S.refresh(); toast('Rate saved'); } }]
  });
}

// ------------------------------------------------------------------ quick expense (widget / shortcut)
/** Minimal entry: amount, what for, who paid; split equally among all members. */
export async function quickExpenseForm(tripId) {
  const { snap } = await st().compute(tripId);
  const trip = snap.trip, base = getCurrency(trip.base_currency_code), members = snap.members;
  const last = await st().getSetting('last_expense_' + tripId, {});
  const h = sheet({
    title: 'Quick expense · ' + trip.name,
    body: `<label class="f" for="amt">Amount (${base.code})</label><div class="amount-box"><input id="amt" inputmode="decimal" autocomplete="off" placeholder="0" autofocus></div>
      <label class="f">What was it for?<input id="desc" placeholder="e.g. Tea, Diesel"></label>
      <label class="f">Paid by<select id="payer"><option value="fund">Common fund</option>${members.map(m => `<option value="${m.id}"${last.payer === m.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <p class="hint">Shared by all ${members.length} member${members.length === 1 ? '' : 's'}${members.some(m => (m.default_units || '1') !== '1') ? ' using their default shares' : ' equally'}. Use “More options” for other splits, currency or a receipt.</p>`,
    onMount(el) { attachCalc($('#amt', el), () => base.digits); },
    actions: [
      { label: 'More options', onClick: async h => { h.close(); await expenseForm(tripId); } },
      { label: 'Save', cls: 'pri', onClick: async h => {
        const el = h.el, amt = toMinor(amountText($('#amt', el).value, base.digits), base.digits), payer = $('#payer', el).value;
        if (!amt) throw new Error('Enter the amount.');
        await st().saveExpense(tripId, { date: todayIso(), description: $('#desc', el).value.trim(), category_id: last.cat || 'cat-other',
          paid_by_type: payer === 'fund' ? 'fund' : 'member', paid_by_member_id: payer === 'fund' ? null : payer, payment_mode: last.mode || 'cash',
          split_mode: members.some(m => (m.default_units || '1') !== '1') ? 'units' : 'equal', units: Object.fromEntries(members.map(m => [m.id, m.default_units || '1'])),
          included: members.map(m => m.id), original_amount_minor: amt, original_currency_code: base.code });
        await st().setSetting('last_expense_' + tripId, { ...last, payer });
        h.close(); await S.refresh(); toast('Expense saved');
      } }
    ]
  });
  return h;
}

// ------------------------------------------------------------------ categories (add, rename, delete)
export function categoriesSheet() {
  return new Promise(resolve => {
    const h = sheet({
      title: 'Categories',
      body: `<div class="row"><input id="cnew" class="inp grow" placeholder="New category, e.g. Snacks" style="margin:0"><button type="button" class="btn pri" id="cadd">Add</button></div>
        <p class="hint" style="margin-top:8px">Tap ✎ to rename. Deleting a category moves its expenses to another one you choose; nothing is lost.</p>
        <div class="list" id="clist"></div>`,
      onMount(el, hs) {
        const draw = async () => {
          const L = await st().listCategoriesWithUse();
          $('#clist', el).innerHTML = L.map(c => `<div class="item" style="cursor:default"><b>${esc(c.name)}</b>
            <span class="row" style="gap:6px;flex-wrap:nowrap"><button type="button" class="btn ghost" style="min-height:44px;padding:0 12px" data-ren="${c.id}" aria-label="Rename ${esc(c.name)}">✎</button>
            ${c.id === 'cat-other' ? '' : `<button type="button" class="btn ghost" style="min-height:44px;padding:0 12px" data-del="${c.id}" aria-label="Delete ${esc(c.name)}">🗑</button>`}</span>
            <small>${c.used ? `${c.used} expense${c.used === 1 ? '' : 's'}` : 'not used yet'}${c.id === 'cat-other' ? ' · always kept' : ''}</small></div>`).join('');
        };
        const run = async fn => { hs.err(''); try { await fn(); await draw(); } catch (e) { hs.err(e.message); } };
        $('#cadd', el).onclick = () => run(async () => { const n = $('#cnew', el).value.trim(); if (!n) throw new Error('Type a category name first.'); await st().addCategory(n); $('#cnew', el).value = ''; toast('Category added'); });
        $('#cnew', el).addEventListener('keydown', e => { if (e.key === 'Enter') $('#cadd', el).click(); });
        $('#clist', el).addEventListener('click', e => {
          const r = e.target.closest('[data-ren]'), d = e.target.closest('[data-del]');
          if (r) run(async () => { const L = await st().listCategories(), c = L.find(x => x.id === r.dataset.ren); const n = await askText('Rename category', 'Category name', c.name); if (n && n !== c.name) { await st().renameCategory(c.id, n); toast('Renamed'); } });
          if (d) run(async () => {
            const L = await st().listCategoriesWithUse(), c = L.find(x => x.id === d.dataset.del);
            let to = 'cat-other';
            if (c.used) {
              to = await new Promise(res => { let pick = null; const s2 = sheet({ title: `Move ${c.used} expense${c.used === 1 ? '' : 's'} to…`,
                body: `<p style="margin-top:0">“${esc(c.name)}” is used by ${c.used} expense${c.used === 1 ? '' : 's'}. Choose where they should go:</p><div class="list">${L.filter(x => x.id !== c.id).map(x => `<div class="item" data-to="${x.id}" role="button"><b>${esc(x.name)}</b><span class="mut">›</span></div>`).join('')}</div>`,
                onMount(e2) { e2.addEventListener('click', ev => { const it = ev.target.closest('[data-to]'); if (it) { pick = it.dataset.to; s2.close(); } }); }, onClose: () => res(pick) }); });
              if (!to) return;
            } else if (!(await confirmDlg(`Delete the category “${c.name}”?`, { ok: 'Delete', danger: true }))) return;
            const n = await st().deleteCategory(c.id, to); toast(n ? `Deleted; ${n} expense${n === 1 ? '' : 's'} moved` : 'Category deleted');
          });
        });
        draw();
      },
      onClose: async () => { await S.refresh(); resolve(); }
    });
  });
}
