// Member balance bubble chart: one bubble per member, area ∝ |net balance| from the ledger,
// teal = will receive, coral = needs to pay, grey = settled. Deterministic, non-overlapping packing.
import { formatMoney } from '../core/money.js';
import { curOf } from '../core/currency.js';
import { esc } from './ui.js';
import { S } from './ctx.js';

const last = new Map();            // tripId -> Map(memberId -> {x,y,r}) for smooth transitions
const seeds = new Map();           // tripId -> layout seed (changed by "Rearrange")
// One colour per member (kept in member order so a person keeps the same colour); drawn see-through.
const PALETTE = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#0aa5a5', '#f032e6', '#9a6324', '#2f7ed8', '#c0392b', '#16a085', '#8e44ad'];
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

/** HTML for the chart panel (SVG drawn after it is in the page, at real pixel size). */
export function bubblePanel(tripId, code, members, opts = {}) {
  const view = S.prefs.balanceView || 'bubbles';
  return `<section class="bpanel" data-bpanel="${esc(tripId)}" data-code="${esc(code)}">
    ${opts.header || ''}
    <div class="bhead"><span class="blab">Balances</span>
      <div class="bseg" role="group" aria-label="Balance view"><button data-bview="bubbles" aria-pressed="${view === 'bubbles'}">Bubbles</button><button data-bview="list" aria-pressed="${view === 'list'}">List</button></div>
      <button class="icon bre" data-speak="${esc(tripId)}" aria-label="Say who should pay" title="Say who should pay">🔊</button>
      ${view === 'bubbles' ? `<button class="icon bre" data-brearrange="${esc(tripId)}" aria-label="Rearrange bubbles" title="Rearrange">⟳</button>` : ''}</div>
    ${view === 'bubbles'
      ? `<div class="bfig" data-members='${esc(JSON.stringify(members.map(m => ({ id: m.id, name: m.name, balance: m.balance, org: !!m.is_organiser, photo: m.photo || '' }))))}'></div>
         <div class="blegend"><span><b class="pos">+</b> to receive</span><span><b class="neg">−</b> to pay</span><span><b>0</b> settled</span></div>`
      : `<div class="list blist">${members.map(m => `<div class="item" data-mstate="${m.id}" data-trip="${esc(tripId)}" role="button" tabindex="0"><b><i class="dot ${m.balance > 0 ? 'b-pos' : m.balance < 0 ? 'b-neg' : 'b-zero'}"></i>${esc(m.name)}${m.is_organiser ? '<span class="chip">organiser</span>' : ''}</b>
          <span class="num ${m.balance > 0 ? 'pos' : m.balance < 0 ? 'neg' : 'mut'}" style="font-weight:800">${m.balance > 0 ? '+' : ''}${formatMoney(m.balance, curOf(code), { style: 'symbol', locale: S.prefs.locale })}</span>
          <small>${m.balance > 0 ? 'to receive' : m.balance < 0 ? 'to pay' : 'settled'}</small></div>`).join('')}</div>`}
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
    let rMin = n > 24 ? 24 : n > 12 ? 30 : 36, rMax = Math.min(W * 0.24, n <= 3 ? 110 : n <= 6 ? 92 : 78);
    let H = Math.round(Math.min(560, Math.max(260, W * 0.78, Math.sqrt(n) * 92)));
    const items = shown.map(m => ({ ...m, w: m.balance ? Math.sqrt(Math.abs(m.balance) / maxAbs) : 0 }));
    let placed = null, scale = 1;
    for (let t = 0; t < 16 && !placed; t++) {
      const rs = items.map(m => ({ ...m, r: Math.max(rMin * Math.min(1, scale + 0.15), (rMin + (rMax - rMin) * m.w) * scale) * (m.balance ? 1 : 0.92) }));
      rs.sort((a, b) => b.r - a.r);
      placed = pack(rs, W, H, 5, seeds.get(tripId) || 0);
      if (!placed) { scale *= 0.9; if (t > 8) H = Math.round(H * 1.08); }
    }
    if (!placed) { fig.innerHTML = '<p class="empty">Too many members to draw — use List view.</p>'; continue; }

    const prev = last.get(tripId) || new Map(), now = new Map();
    const colorOf = new Map(members.map((m, i) => [m.id, PALETTE[i % PALETTE.length]]));
    const body = placed.map(m => {
      const p = prev.get(m.id) || { x: W / 2, y: H / 2, r: 0 };
      now.set(m.id, { x: m.x, y: m.y, r: m.r });
      const cls = m.balance > 0 ? 'b-pos' : m.balance < 0 ? 'b-neg' : 'b-zero';
      const status = m.balance > 0 ? 'to receive' : m.balance < 0 ? 'to pay' : 'settled';
      const nameFs = Math.max(11, Math.min(18, m.r * 0.3));
      const maxChars = Math.max(3, Math.floor((m.r * 1.62) / (nameFs * 0.56)));
      const name = m.name.length > maxChars ? m.name.slice(0, maxChars - 1) + '…' : m.name;
      let amt = (m.balance > 0 ? '+' : m.balance < 0 ? '−' : '') + formatMoney(Math.abs(m.balance), cur, { style: 'symbol', locale: S.prefs.locale, trim: true });
      let amtFs = Math.max(11, Math.min(21, m.r * 0.32));
      const fit = (s, fs) => s.length * fs * 0.58 <= m.r * 1.72;
      if (!fit(amt, amtFs)) amtFs = Math.max(10, (m.r * 1.72) / (amt.length * 0.58));
      if (!fit(amt, amtFs)) { amt = (m.balance > 0 ? '+' : m.balance < 0 ? '−' : '') + compact(m.balance, cur); amtFs = Math.max(10, Math.min(amtFs + 2, (m.r * 1.72) / (amt.length * 0.58))); }
      const showStatus = m.r >= 46;
      const label = `${m.name}${m.org ? ' (organiser)' : ''}: ${status} ${formatMoney(Math.abs(m.balance), cur)}`;
      return `<g class="bub ${cls}${m.photo ? " hp" : ""}" data-mstate="${esc(m.id)}" data-trip="${esc(tripId)}" role="button" tabindex="0" aria-label="${esc(label)}"
          style="transform:translate(${p.x}px,${p.y}px)" data-tx="${m.x}" data-ty="${m.y}">
        <g class="fl" style="animation-duration:${(5.5 + (hashOf(m.id) % 40) / 10).toFixed(1)}s;animation-delay:-${(hashOf(m.id + 'd') % 50) / 10}s;--fx:${(hashOf(m.id + 'x') % 7) - 3}px;--fy:${(hashOf(m.id + 'y') % 2) ? 4 : -4}px">
        ${m.photo ? `<clipPath id="cp-${esc(m.id)}"><circle r="${p.r}" data-r="${m.r}"></circle></clipPath><image href="${esc(m.photo)}" x="${-m.r}" y="${-m.r}" width="${2 * m.r}" height="${2 * m.r}" preserveAspectRatio="xMidYMid slice" clip-path="url(#cp-${esc(m.id)})"></image>` : ''}
        <circle class="fillc${m.photo ? ' tint' : ''}" r="${p.r}" data-r="${m.r}" style="fill:${colorOf.get(m.id)}"></circle>${m.org ? `<circle class="ring" r="${p.r}" data-r="${m.r + 3}"></circle>` : ''}
        <text class="bn" y="${showStatus ? -m.r * 0.22 : -m.r * 0.12}" style="font-size:${nameFs}px">${esc(name)}</text>
        <text class="ba" y="${showStatus ? m.r * 0.16 : m.r * 0.28}" style="font-size:${amtFs}px">${esc(amt)}</text>
        ${showStatus ? `<text class="bs" y="${m.r * 0.46}" style="font-size:${Math.max(10, Math.min(12.5, m.r * 0.19))}px">${m.org ? 'organiser' : status}</text>` : ''}
      </g></g>`;
    }).join('');
    fig.style.height = H + 'px';
    fig.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Member balances bubble chart">${body}</svg>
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
