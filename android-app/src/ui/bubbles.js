// Member balances panel (List by default, optional bubble chart): one bubble per member, area ∝ |net balance| from the ledger,
// teal = will receive, coral = needs to pay, grey = settled. Deterministic, non-overlapping packing.
import { formatMoney } from '../core/money.js';
import { curOf } from '../core/currency.js';
import { esc } from './ui.js';
import { S } from './ctx.js';
import { icon } from './icons.js';

const last = new Map();            // tripId -> Map(memberId -> {x,y,r}) for smooth transitions
const seeds = new Map();           // tripId -> layout seed (changed by "Rearrange")
// One colour per member (kept in member order so a person keeps the same colour); drawn see-through.
const PALETTE = ['#2196F3', '#00C9B7', '#FFB52E', '#A855F7', '#FF2680', '#35E68A', '#FF7A45', '#5B7CFF', '#E040FB', '#14B8A6', '#F97316', '#7C3AED'];
/** Lighter / darker shade of a #rrggbb colour (k > 0 towards white, k < 0 towards black). */
const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k))); return '#' + c.map(v => v.toString(16).padStart(2, '0')).join(''); };
const PERSON = 'M0-7.2a3.6 3.6 0 1 1 0 7.2a3.6 3.6 0 1 1 0-7.2zM-6.5 7.2c0-3.6 2.9-5.6 6.5-5.6s6.5 2 6.5 5.6z';
const hashOf = t => { let h = 7; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const MAX_BUBBLES = 40;

export function rearrange(tripId) { seeds.set(tripId, ((seeds.get(tripId) || 0) + 1) % 12); }

/** Pack circles (largest first) on an elliptical spiral from the centre. Returns placed items or null. */
function pack(items, W, H, gap, seed) {
  const placed = [], cx = W / 2, cy = H / 2, a0 = seed * 0.9;
  for (const it of items) {
    let ok = false;
    for (let k = 0; k < 4000 && !ok; k++) {
      const a = a0 + k * 0.33, d = 1.15 * k ** 0.92;
      const x = cx + Math.cos(a) * d * 1.2, y = cy + Math.sin(a) * d * 0.85;
      if (x - it.r < gap || x + it.r > W - gap || y - it.r < gap || y + it.r > H - gap) continue;
      let hit = false;
      for (const p of placed) { const dx = p.x - x, dy = p.y - y, m = p.r + it.r + gap; if (dx * dx + dy * dy < m * m) { hit = true; break; } }
      if (!hit) { placed.push({ ...it, x, y }); ok = true; }
    }
    if (!ok) return null;
  }
  return placed;
}

function compact(minor, cur) {
  const v = Math.abs(minor) / 10 ** cur.digits, sym = /^[A-Z]{2,4}$/.test(cur.symbol) ? cur.code + ' ' : cur.symbol;
  if (cur.code === 'INR' && v >= 1e5) return sym + (v >= 1e7 ? (v / 1e7).toFixed(1) + 'Cr' : (v / 1e5).toFixed(1) + 'L');
  if (v >= 1e6) return sym + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e4) return sym + (v / 1e3).toFixed(1) + 'K';
  return sym + Math.round(v).toLocaleString('en-IN');
}

/** Status of a member's balance in the organiser's words. */
function statusOf(m) {
  if (!m.balance) return { text: 'settled', cls: 'st-zero' };
  if (m.is_organiser) return m.balance > 0 ? { text: 'fund owes you', cls: 'st-pos' } : { text: 'you owe the fund', cls: 'st-neg' };
  return m.balance < 0 ? { text: 'owes you', cls: 'st-neg' } : { text: 'you owe', cls: 'st-pos' };
}

/** Friendly panel body when every balance is zero (instead of an empty chart). */
function emptyState(members) {
  const active = members.some(m => m.share || m.advances || m.personal || m.paid_in || m.refunds);
  return `<div class="bempty"><span class="bempty-ic${active ? '' : ' idle'}">${icon(active ? 'check' : 'coins', 30)}</span>
    <b>${active ? 'All settled up' : 'No balances yet'}</b>
    <p>${active ? `Nobody owes anything on this trip. ${members.length} member${members.length === 1 ? ' is' : 's are'} square.` : 'Add an advance or an expense and each member’s balance will show here.'}</p></div>`;
}

/** List view: name, status (owes you / you owe / settled), exact amount, Settle up when outstanding. */
function balanceList(tripId, code, members) {
  const cur = curOf(code), rows = members.slice().sort((a, b) => (b.is_organiser ? 1 : 0) - (a.is_organiser ? 1 : 0));
  return `<div class="blist">${rows.map(m => {
    const st = statusOf(m), amt = formatMoney(Math.abs(m.balance), cur, { style: 'symbol', locale: S.prefs.locale });
    const dot = m.balance > 0 ? 'b-pos' : m.balance < 0 ? 'b-neg' : 'b-zero';
    return `<div class="brow" data-mstate="${esc(m.id)}" data-trip="${esc(tripId)}">
      <button class="bwho" data-mstate="${esc(m.id)}" data-trip="${esc(tripId)}" aria-label="${esc(`${m.name}${m.is_organiser ? ' (you)' : ''}: ${st.text} ${m.balance ? amt : ''}. Open statement`)}"><i class="dot ${dot}"></i><span class="bnm">${esc(m.name)}</span>${m.is_organiser ? '<span class="chip">you</span>' : ''}</button>
      <span class="bamt ${m.balance ? '' : 'mut'}">${amt}</span>
      <span class="bst ${st.cls}">${st.text}</span>
      <span class="bact">${m.balance && !m.is_organiser ? `<button class="btn bsettle" data-settle="${esc(m.id)}" data-trip="${esc(tripId)}">Settle up</button>` : ''}</span>
    </div>`; }).join('')}</div>`;
}

/** HTML for the balances panel. List is the default; Bubbles is an optional view. */
export function bubblePanel(tripId, code, members, opts = {}) {
  const view = S.prefs.balanceView === 'bubbles' ? 'bubbles' : 'list';
  const allZero = members.length > 0 && members.every(m => !m.balance);
  const speak = `<button class="icon bre" data-speak="${esc(tripId)}" aria-label="Say who should pay">${icon('speaker', 22)}</button>`;
  let body;
  if (!members.length) body = '<p class="empty">Add members to see their balances here.</p>';
  else if (allZero) body = emptyState(members);
  else if (view === 'bubbles') body = `<div class="bfig" data-members='${esc(JSON.stringify(members.map(m => ({ id: m.id, name: m.name, balance: m.balance, org: !!m.is_organiser, photo: m.photo || '' }))))}'></div>
         <div class="blegend"><span><i class="ld pos"></i>Will receive</span><span><i class="ld neg"></i>Will pay</span><span class="grow"></span>
           ${speak}<button class="icon bre" data-brearrange="${esc(tripId)}" aria-label="Rearrange bubbles">${icon('shuffle', 22)}</button></div>`;
  else body = `${balanceList(tripId, code, members)}<div class="row" style="justify-content:flex-end;margin-top:4px">${speak}</div>`;
  return `<section class="bpanel" data-bpanel="${esc(tripId)}" data-code="${esc(code)}">
    ${opts.header || ''}
    <div class="bhead"><span class="blab">${icon('people', 28)}Balances</span>
      ${members.length && !allZero ? `<div class="bseg" role="group" aria-label="Balance view"><button data-bview="list" aria-pressed="${view === 'list'}">List</button><button data-bview="bubbles" aria-pressed="${view === 'bubbles'}">Bubbles</button></div>` : ''}
</div>
    ${body}
  </section>`;
}

/** Draw every bubble chart currently in the page. Call after render. */
export function drawBubbles() {
  for (const fig of document.querySelectorAll('.bfig')) {
    const panel = fig.closest('.bpanel'), tripId = panel.dataset.bpanel, cur = curOf(panel.dataset.code);
    let members; try { members = JSON.parse(fig.dataset.members); } catch { continue; }
    if (!members.length) { fig.innerHTML = '<p class="empty">Add members to see their balances here.</p>'; continue; }
    const W = Math.max(280, fig.clientWidth || 340);
    let shown = members.slice().sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
    const hidden = Math.max(0, shown.length - MAX_BUBBLES); shown = shown.slice(0, MAX_BUBBLES);
    const maxAbs = Math.max(1, ...shown.map(m => Math.abs(m.balance)));
    const n = shown.length;
    // Rows of bubbles (like the design): up to 4 per row on a phone, centred; size grows a little with the balance.
    const perRow = Math.max(2, Math.min(n <= 4 ? n : 4, Math.floor(W / 84))) + (W > 560 && n > 4 ? 2 : 0);
    const cols = Math.min(n, perRow), cellW = W / cols, rMax = Math.min(cellW / 2 - 3, n <= 2 ? 96 : 78), rMin = rMax * 0.82, rowH = 2 * rMax + 6;
    const seed = seeds.get(tripId) || 0, order = shown.slice();
    for (let k = 0; k < seed; k++) order.push(order.shift());
    const placed = order.map((m, i) => {
      const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols), col = i % cols;
      const w = m.balance ? Math.sqrt(Math.abs(m.balance) / maxAbs) : 0;
      return { ...m, r: (rMin + (rMax - rMin) * w) * (m.balance ? 1 : 0.9), x: (W - inRow * cellW) / 2 + cellW * (col + 0.5), y: row * rowH + rowH / 2 + 6 };
    });
    const H = Math.ceil(Math.ceil(n / cols) * rowH + 12);

    const prev = last.get(tripId) || new Map(), now = new Map();
    const colorOf = new Map(members.map((m, i) => [m.id, PALETTE[i % PALETTE.length]]));
    const defs = [];
    const body = placed.map((m, i) => {
      const p = prev.get(m.id) || { x: W / 2, y: H / 2, r: 0 };
      now.set(m.id, { x: m.x, y: m.y, r: m.r });
      const cls = m.balance > 0 ? 'b-pos' : m.balance < 0 ? 'b-neg' : 'b-zero';
      const status = m.balance > 0 ? 'to receive' : m.balance < 0 ? 'to pay' : 'settled';
      const nameFs = Math.max(11, Math.min(18, m.r * 0.27));
      const maxChars = Math.max(3, Math.floor((m.r * 1.62) / (nameFs * 0.56)));
      const name = m.name.length > maxChars ? m.name.slice(0, maxChars - 1) + '…' : m.name;
      // Bubbles show whole rupees (exact amounts are in List view and statements).
      const symW = /^[A-Z]{2,4}$/.test(cur.symbol) ? cur.code + ' ' : cur.symbol;
      let amt = (m.balance > 0 ? '+' : m.balance < 0 ? '−' : '') + symW + Math.round(Math.abs(m.balance) / 10 ** cur.digits).toLocaleString(cur.code === 'INR' ? 'en-IN' : 'en-US');
      let amtFs = Math.max(11, Math.min(21, m.r * 0.32));
      const fit = (s, fs) => s.length * fs * 0.62 <= m.r * 1.6;
      if (!fit(amt, amtFs)) amtFs = Math.max(10, (m.r * 1.6) / (amt.length * 0.62));
      if (!fit(amt, amtFs) && cur.digits) {   // drop the paise/cents first: ₹5,062.50 → ₹5,063
        const sym = /^[A-Z]{2,4}$/.test(cur.symbol) ? cur.code + ' ' : cur.symbol;
        amt = (m.balance > 0 ? '+' : m.balance < 0 ? '−' : '') + sym + Math.round(Math.abs(m.balance) / 10 ** cur.digits).toLocaleString(cur.code === 'INR' ? 'en-IN' : 'en-US');
        amtFs = Math.max(11, Math.min(21, m.r * 0.32)); if (!fit(amt, amtFs)) amtFs = Math.max(10, (m.r * 1.6) / (amt.length * 0.62));
      }
      if (!fit(amt, amtFs)) { amt = (m.balance > 0 ? '+' : m.balance < 0 ? '−' : '') + compact(m.balance, cur); amtFs = Math.max(10, Math.min(amtFs + 2, (m.r * 1.6) / (amt.length * 0.62))); }
      const showStatus = false, showIcon = !m.photo && m.r >= 33;
      const col = colorOf.get(m.id), gid = `bg-${i}`;
      defs.push(`<radialGradient id="${gid}" cx="35%" cy="28%" r="78%"><stop offset="0" stop-color="${shade(col, 0.55)}"/><stop offset=".45" stop-color="${col}"/><stop offset="1" stop-color="${shade(col, -0.45)}"/></radialGradient>`);
      const label = `${m.name}${m.org ? ' (organiser)' : ''}: ${status} ${formatMoney(Math.abs(m.balance), cur)}`;
      return `<g class="bub ${cls}${m.photo ? " hp" : ""}" data-mstate="${esc(m.id)}" data-trip="${esc(tripId)}" role="button" tabindex="0" aria-label="${esc(label)}"
          style="transform:translate(${p.x}px,${p.y}px)" data-tx="${m.x}" data-ty="${m.y}">
        <g class="fl" style="animation-duration:${(5.5 + (hashOf(m.id) % 40) / 10).toFixed(1)}s;animation-delay:-${(hashOf(m.id + 'd') % 50) / 10}s;--fx:${(hashOf(m.id + 'x') % 7) - 3}px;--fy:${(hashOf(m.id + 'y') % 2) ? 4 : -4}px">
        ${m.photo ? `<clipPath id="cp-${esc(m.id)}"><circle r="${p.r}" data-r="${m.r}"></circle></clipPath><image href="${esc(m.photo)}" x="${-m.r}" y="${-m.r}" width="${2 * m.r}" height="${2 * m.r}" preserveAspectRatio="xMidYMid slice" clip-path="url(#cp-${esc(m.id)})"></image>` : ''}
        <circle class="glow" r="${p.r}" data-r="${m.r}" style="fill:${col}"></circle>
        <circle class="fillc${m.photo ? ' tint' : ''}" r="${p.r}" data-r="${m.r}" style="fill:url(#${gid});stroke:${shade(col, 0.35)}"></circle>
        <ellipse class="shine" cx="${-m.r * 0.28}" cy="${-m.r * 0.5}" rx="${m.r * 0.42}" ry="${m.r * 0.2}"></ellipse>${m.org ? `<circle class="ring" r="${p.r}" data-r="${m.r + 4}"></circle>` : ''}
        ${showIcon ? `<path class="pic" d="${PERSON}" transform="translate(0 ${-m.r * 0.5}) scale(${(m.r / 46).toFixed(2)})"></path>` : ''}
        <text class="bn" y="${showIcon ? m.r * 0.02 : -m.r * 0.14}" style="font-size:${nameFs}px">${esc(name)}</text>
        <text class="ba ${m.balance > 0 ? 'cp' : m.balance < 0 ? 'cn' : ''}" y="${showIcon ? m.r * 0.4 : m.r * 0.28}" style="font-size:${amtFs}px">${esc(amt)}</text>
        ${showStatus ? `<text class="bs" y="${m.r * 0.46}" style="font-size:${Math.max(10, Math.min(12.5, m.r * 0.19))}px">${m.org ? 'organiser' : status}</text>` : ''}
      </g></g>`;
    }).join('');
    fig.style.height = H + 'px';
    fig.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Member balances bubble chart"><defs>${defs.join('')}</defs>${body}</svg>
      ${hidden ? `<p class="hint" style="text-align:center;margin:4px 0 0">${hidden} smaller balance${hidden > 1 ? 's' : ''} shown in List view</p>` : ''}`;
    last.set(tripId, now);
    // animate to the new layout on the next frame
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const g of fig.querySelectorAll('.bub')) {
        g.style.transform = `translate(${g.dataset.tx}px,${g.dataset.ty}px)`;
        for (const c of g.querySelectorAll('circle')) c.setAttribute('r', c.dataset.r), (c.style.r = c.dataset.r + 'px');
      }
    }));
  }
}

let ro = null, roTimer;
/** Redraw when the screen width changes (rotation, split screen). */
export function watchBubbleResize() {
  if (ro || typeof ResizeObserver === 'undefined') return;
  let lastW = 0;
  ro = new ResizeObserver(() => { const w = document.getElementById('main')?.clientWidth || 0; if (Math.abs(w - lastW) < 8) return; lastW = w; clearTimeout(roTimer); roTimer = setTimeout(drawBubbles, 120); });
  ro.observe(document.getElementById('main'));
}
