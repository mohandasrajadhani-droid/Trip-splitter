// Data access layer. Every write runs inside one transaction and writes an audit log row.
import { MIGRATIONS, SCHEMA_VERSION, DEFAULT_CATEGORIES } from './schema.js';
import { CURRENCIES, getCurrency } from '../core/currency.js';
import { allocate, parseUnits, parseRate, convertMinor, toMinor } from '../core/money.js';
import { computeTrip, memberStatement } from '../core/engine.js';

export const nowIso = () => new Date().toISOString();
export const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
export const normPhone = p => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 12 && d.startsWith('91')) d = d.slice(2); else if (d.length === 11 && /^0[6-9]/.test(d)) d = d.slice(1); return d; };
const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z'));
const MODES = ['cash', 'upi', 'bank'];
const ACCOUNT_NAMES = { cash: 'Cash', upi: 'UPI', bank: 'Bank' };

export class AppError extends Error { constructor(msg, code = 'invalid') { super(msg); this.code = code; } }
const fail = (msg, code) => { throw new AppError(msg, code); };

export class Store {
  constructor(driver) { this.d = driver; this.q = Promise.resolve(); }

  /** Serialise all database work through one queue. */
  _lock(fn) { const p = this.q.then(fn, fn); this.q = p.catch(() => {}); return p; }
  read(fn) { return this._lock(() => fn(this.d)); }
  tx(fn) {
    return this._lock(async () => {
      await this.d.begin();
      try { const r = await fn(this.d); await this.d.commit(); return r; }
      catch (e) { await this.d.rollback(); throw e; }
    });
  }
  async _audit(d, trip_id, entity, entity_id, action, before, after) {
    await d.run('INSERT INTO audit_logs (at, trip_id, entity, entity_id, action, before_json, after_json) VALUES (?,?,?,?,?,?,?)',
      [nowIso(), trip_id, entity, entity_id, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]);
  }

  // ---------- setup ----------
  async init() {
    await this._lock(async () => {
      await this.d.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);');
      const done = new Set((await this.d.all('SELECT version FROM schema_migrations')).map(r => r.version));
      for (const m of MIGRATIONS) {
        if (done.has(m.version)) continue;
        await this.d.begin();
        try {
          await this.d.exec(m.sql.replace(/CREATE TABLE IF NOT EXISTS schema_migrations[^;]+;/, ''));
          await this.d.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)', [m.version, m.name, nowIso()]);
          await this.d.commit();
        } catch (e) { await this.d.rollback(); throw new AppError(`Database upgrade ${m.version} failed: ${e.message}`, 'migration'); }
      }
      await this.d.begin();
      try {
        for (const c of CURRENCIES)
          await this.d.run(`INSERT INTO currencies (code, numeric_code, name, minor_units, symbol, countries) VALUES (?,?,?,?,?,?)
            ON CONFLICT(code) DO UPDATE SET name=excluded.name, minor_units=excluded.minor_units, symbol=excluded.symbol, countries=excluded.countries, numeric_code=excluded.numeric_code`,
            [c.code, c.num, c.name, c.digits, c.symbol, JSON.stringify(c.countries)]);
        let i = 0;
        for (const n of DEFAULT_CATEGORIES)
          await this.d.run('INSERT OR IGNORE INTO categories (id, name, is_system, sort_order) VALUES (?,?,1,?)', ['cat-' + n.toLowerCase(), n, (i++) * 10]);
        await this.d.commit();
      } catch (e) { await this.d.rollback(); throw e; }
    });
    return this;
  }
  schemaVersion() { return this.read(async d => (await d.all('SELECT MAX(version) v FROM schema_migrations'))[0].v); }
  static get SCHEMA_VERSION() { return SCHEMA_VERSION; }

  // ---------- settings ----------
  async getSetting(key, def = null) { return this.read(async d => { const r = await d.all('SELECT value FROM app_settings WHERE key=?', [key]); return r.length ? JSON.parse(r[0].value) : def; }); }
  async setSetting(key, value) { return this.tx(d => d.run('INSERT INTO app_settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, JSON.stringify(value)])); }

  // ---------- categories ----------
  listCategories() { return this.read(d => d.all('SELECT * FROM categories ORDER BY sort_order, name')); }
  async addCategory(name) {
    name = String(name || '').trim(); if (!name) fail('Enter a category name.');
    if (name.length > 40) fail('Keep the name under 40 letters.');
    return this.tx(async d => {
      const ex = await d.all('SELECT id FROM categories WHERE name = ? COLLATE NOCASE', [name]);
      if (ex.length) return ex[0].id;
      const id = uid(); await d.run('INSERT INTO categories (id, name, is_system, sort_order) VALUES (?,?,0,500)', [id, name]); return id;
    });
  }

  /** Categories with how many expenses use each. */
  listCategoriesWithUse() {
    return this.read(d => d.all(`SELECT c.*, (SELECT COUNT(*) FROM expenses e WHERE e.category_id=c.id) used FROM categories c ORDER BY c.sort_order, c.name`));
  }
  async renameCategory(id, name) {
    name = String(name || '').trim(); if (!name) fail('Enter a category name.');
    if (name.length > 40) fail('Keep the name under 40 letters.');
    return this.tx(async d => {
      const c = (await d.all('SELECT * FROM categories WHERE id=?', [id]))[0]; if (!c) fail('Category not found.', 'notfound');
      if ((await d.all('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id<>?', [name, id])).length) fail(`A category named “${name}” already exists.`, 'duplicate');
      await d.run('UPDATE categories SET name=? WHERE id=?', [name, id]);
      await this._audit(d, null, 'category', id, 'rename', { name: c.name }, { name });
    });
  }
  /** Delete a category; its expenses move to moveTo (default: Other). "Other" itself cannot be deleted. */
  async deleteCategory(id, moveTo = 'cat-other') {
    if (id === 'cat-other') fail('“Other” is kept so every expense always has a category.');
    return this.tx(async d => {
      const c = (await d.all('SELECT * FROM categories WHERE id=?', [id]))[0]; if (!c) return 0;
      if (moveTo === id || !(await d.all('SELECT id FROM categories WHERE id=?', [moveTo])).length) fail('Choose another category to move the expenses to.');
      const n = (await d.run('UPDATE expenses SET category_id=? WHERE category_id=?', [moveTo, id])).changes;
      // recurring templates that use it
      for (const r of await d.all('SELECT id, template_json FROM recurring_expenses')) {
        const t = JSON.parse(r.template_json); if (t.category_id === id) { t.category_id = moveTo; await d.run('UPDATE recurring_expenses SET template_json=? WHERE id=?', [JSON.stringify(t), r.id]); }
      }
      await d.run('DELETE FROM categories WHERE id=?', [id]);
      await this._audit(d, null, 'category', id, 'delete', c, { moved_to: moveTo, expenses: n });
      return n;
    });
  }

  // ---------- trips ----------
  listTrips() {
    return this.read(d => d.all(`SELECT t.*, (SELECT COUNT(*) FROM members m WHERE m.trip_id=t.id) member_count,
      (SELECT COUNT(*) FROM expenses e WHERE e.trip_id=t.id) expense_count FROM trips t
      ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END, COALESCE(t.start_date, t.created_at) DESC`));
  }
  async getTrip(id) { return this.read(async d => (await d.all('SELECT * FROM trips WHERE id=?', [id]))[0] || null); }

  async createTrip(t) {
    const name = String(t.name || '').trim(); if (!name) fail('Enter a trip name.');
    const cur = getCurrency(t.currency || 'INR'); if (!cur) fail('Choose a valid currency.');
    for (const k of ['start_date', 'end_date']) if (t[k] && !isDate(t[k])) fail('Enter valid dates.');
    if (t.start_date && t.end_date && t.end_date < t.start_date) fail('End date is before the start date.');
    const orgName = String(t.organiser_name || 'Me').trim() || 'Me';
    return this.tx(async d => {
      const id = t.id || uid(), now = nowIso();
      await d.run(`INSERT INTO trips (id, name, destination, description, start_date, end_date, status, base_currency_code, currency_symbol, currency_decimal_places, legacy_id, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id, name, t.destination || '', t.description || '', t.start_date || null, t.end_date || null, t.status || 'active', cur.code, cur.symbol, cur.digits, t.legacy_id || null, now, now]);
      for (const k of MODES) await d.run('INSERT INTO payment_accounts (id, trip_id, kind, name) VALUES (?,?,?,?)', [id + ':' + k, id, k, ACCOUNT_NAMES[k]]);
      if (!t.skip_organiser) await d.run('INSERT INTO members (id, trip_id, name, phone, phone_norm, is_organiser, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)',
        [uid(), id, orgName, t.organiser_phone || '', normPhone(t.organiser_phone), now, now]);
      await this._audit(d, id, 'trip', id, 'create', null, { name, currency: cur.code });
      return id;
    });
  }

  async updateTrip(id, p) {
    return this.tx(async d => {
      const t = (await d.all('SELECT * FROM trips WHERE id=?', [id]))[0]; if (!t) fail('Trip not found.', 'notfound');
      const name = p.name !== undefined ? String(p.name).trim() : t.name; if (!name) fail('Enter a trip name.');
      const start = p.start_date !== undefined ? p.start_date || null : t.start_date, end = p.end_date !== undefined ? p.end_date || null : t.end_date;
      for (const x of [start, end]) if (x && !isDate(x)) fail('Enter valid dates.');
      if (start && end && end < start) fail('End date is before the start date.');
      const status = p.status || t.status; if (!['active', 'completed', 'archived'].includes(status)) fail('Invalid status.');
      let code = t.base_currency_code, sym = t.currency_symbol, dig = t.currency_decimal_places;
      if (p.currency && p.currency !== t.base_currency_code) {
        const n = (await d.all(`SELECT (SELECT COUNT(*) FROM advances WHERE trip_id=?1)+(SELECT COUNT(*) FROM expenses WHERE trip_id=?1)+(SELECT COUNT(*) FROM settlements WHERE trip_id=?1) n`, [id]))[0].n;
        if (n > 0) fail('The trip currency can only be changed before any advance, expense or settlement is recorded.', 'locked');
        const c = getCurrency(p.currency); if (!c) fail('Choose a valid currency.');
        code = c.code; sym = c.symbol; dig = c.digits;
      }
      await d.run(`UPDATE trips SET name=?, destination=?, description=?, start_date=?, end_date=?, status=?, base_currency_code=?, currency_symbol=?, currency_decimal_places=?, updated_at=? WHERE id=?`,
        [name, p.destination ?? t.destination, p.description ?? t.description, start, end, status, code, sym, dig, nowIso(), id]);
      await this._audit(d, id, 'trip', id, 'update', t, p);
    });
  }

  async deleteTrip(id) {
    return this.tx(async d => {
      const t = (await d.all('SELECT * FROM trips WHERE id=?', [id]))[0]; if (!t) return [];
      const files = (await d.all('SELECT r.file_name FROM expense_receipts r JOIN expenses e ON e.id=r.expense_id WHERE e.trip_id=?', [id])).map(r => r.file_name);
      const photos = (await d.all("SELECT photo_file FROM members WHERE trip_id=? AND photo_file<>''", [id])).map(r => r.photo_file);
      if (t.cover_file) photos.push(t.cover_file);
      files.photos = photos;
      await d.run('DELETE FROM fund_transactions WHERE trip_id=?', [id]);
      await d.run('DELETE FROM settlements WHERE trip_id=? AND reverses_id IS NOT NULL', [id]);
      await d.run('DELETE FROM trips WHERE id=?', [id]);
      await this._audit(d, null, 'trip', id, 'delete', t, null);
      return files;
    });
  }

  // ---------- members ----------
  listMembers(tripId) { return this.read(d => d.all('SELECT * FROM members WHERE trip_id=? ORDER BY is_organiser DESC, name COLLATE NOCASE', [tripId])); }
  async _checkMemberDup(d, tripId, name, phoneNorm, exceptId) {
    const r = await d.all(`SELECT name, phone FROM members WHERE trip_id=? AND id<>? AND (name = ? COLLATE NOCASE OR (?<>'' AND phone_norm=?))`, [tripId, exceptId || '', name, phoneNorm, phoneNorm]);
    if (r.length) fail(r[0].name.toLowerCase() === name.toLowerCase() ? `A member named “${r[0].name}” already exists.` : `This number already belongs to ${r[0].name}.`, 'duplicate');
  }
  async addMember(tripId, m) {
    const name = String(m.name || '').trim(); if (!name) fail('Enter a name.');
    const phone = String(m.phone || '').trim(), pn = normPhone(phone);
    return this.tx(async d => {
      await this._checkMemberDup(d, tripId, name, pn);
      const id = m.id || uid(), now = nowIso();
      if (m.is_organiser) await d.run('UPDATE members SET is_organiser=0 WHERE trip_id=?', [tripId]);
      const du = String(m.default_units ?? '1').trim() || '1'; if (parseUnits(du) === null || parseUnits(du) <= 0) fail('Default share must be a number above zero, like 1, 0.5 or 3.');
      await d.run('INSERT INTO members (id, trip_id, name, phone, phone_norm, is_organiser, notes, default_units, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [id, tripId, name, phone, pn, m.is_organiser ? 1 : 0, m.notes || '', du, now, now]);
      await this._audit(d, tripId, 'member', id, 'create', null, { name, phone });
      return id;
    });
  }
  /** Add many people at once (contacts, VCF, WhatsApp). Duplicates are skipped and reported. */
  async addMembersBulk(tripId, list) {
    return this.tx(async d => {
      const ex = await d.all('SELECT name, phone_norm FROM members WHERE trip_id=?', [tripId]);
      const names = new Set(ex.map(r => r.name.toLowerCase())), phones = new Set(ex.map(r => r.phone_norm).filter(Boolean));
      const added = [], skipped = [], now = nowIso();
      for (const p of list) {
        const name = String(p.name || '').trim(), phone = String(p.phone || '').trim(), pn = normPhone(phone);
        if (!name) { skipped.push({ name: phone || '(blank)', reason: 'no name' }); continue; }
        if (names.has(name.toLowerCase())) { skipped.push({ name, reason: 'same name already added' }); continue; }
        if (pn && phones.has(pn)) { skipped.push({ name, reason: 'same number already added' }); continue; }
        const id = uid();
        await d.run('INSERT INTO members (id, trip_id, name, phone, phone_norm, is_organiser, created_at, updated_at) VALUES (?,?,?,?,?,0,?,?)', [id, tripId, name, phone, pn, now, now]);
        names.add(name.toLowerCase()); if (pn) phones.add(pn); added.push(id);
      }
      if (added.length) await this._audit(d, tripId, 'member', 'bulk', 'create', null, { added: added.length, skipped: skipped.length });
      return { added, skipped };
    });
  }
  async updateMember(id, m) {
    return this.tx(async d => {
      const o = (await d.all('SELECT * FROM members WHERE id=?', [id]))[0]; if (!o) fail('Member not found.', 'notfound');
      const name = String(m.name ?? o.name).trim(); if (!name) fail('Enter a name.');
      const phone = String(m.phone ?? o.phone).trim(), pn = normPhone(phone);
      await this._checkMemberDup(d, o.trip_id, name, pn, id);
      const org = m.is_organiser === undefined ? o.is_organiser : m.is_organiser ? 1 : 0;
      if (org && !o.is_organiser) await d.run('UPDATE members SET is_organiser=0 WHERE trip_id=?', [o.trip_id]);
      const du = String(m.default_units ?? o.default_units ?? '1').trim() || '1'; if (parseUnits(du) === null || parseUnits(du) <= 0) fail('Default share must be a number above zero, like 1, 0.5 or 3.');
      await d.run('UPDATE members SET name=?, phone=?, phone_norm=?, is_organiser=?, notes=?, default_units=?, updated_at=? WHERE id=?', [name, phone, pn, org, m.notes ?? o.notes, du, nowIso(), id]);
      await this._audit(d, o.trip_id, 'member', id, 'update', o, m);
    });
  }
  /** Set or clear a member photo. Returns the previous file name (to delete). */
  async setMemberPhoto(id, fileName) {
    return this.tx(async d => {
      const o = (await d.all('SELECT * FROM members WHERE id=?', [id]))[0]; if (!o) fail('Member not found.', 'notfound');
      await d.run('UPDATE members SET photo_file=?, updated_at=? WHERE id=?', [fileName || '', nowIso(), id]);
      await this._audit(d, o.trip_id, 'member', id, fileName ? 'photo' : 'photo_remove', null, null);
      return o.photo_file || '';
    });
  }
  /** Set (or clear with '') the trip's cover photo; returns the old file name so the caller can delete it. */
  async setTripCover(id, fileName) {
    return this.tx(async d => {
      const t = (await d.all('SELECT * FROM trips WHERE id=?', [id]))[0]; if (!t) fail('Trip not found.', 'notfound');
      await d.run('UPDATE trips SET cover_file=?, updated_at=? WHERE id=?', [fileName || '', nowIso(), id]);
      await this._audit(d, id, 'trip', id, fileName ? 'cover' : 'cover_remove', null, null);
      return t.cover_file || '';
    });
  }
  allPhotoFiles() { return this.read(async d => (await d.all("SELECT photo_file FROM members WHERE photo_file<>''")).map(r => r.photo_file)); }
  async memberUsage(id) {
    return this.read(async d => (await d.all(`SELECT (SELECT COUNT(*) FROM advances WHERE member_id=?1) a, (SELECT COUNT(*) FROM expenses WHERE paid_by_member_id=?1) + (SELECT COUNT(*) FROM expense_payers WHERE member_id=?1) p,
      (SELECT COUNT(*) FROM expense_shares WHERE member_id=?1) s, (SELECT COUNT(*) FROM settlements WHERE member_id=?1) t`, [id]))[0]);
  }
  async deleteMember(id) {
    const u = await this.memberUsage(id);
    if (u.a + u.p + u.s + u.t > 0) fail('This member has advances, expense shares or settlements. Remove them from those entries first.', 'in_use');
    return this.tx(async d => {
      const o = (await d.all('SELECT * FROM members WHERE id=?', [id]))[0]; if (!o) return;
      await d.run('DELETE FROM members WHERE id=?', [id]);
      await this._audit(d, o.trip_id, 'member', id, 'delete', o, null);
      return o.photo_file || '';
    });
  }

  // ---------- accounts ----------
  async _account(d, tripId, mode) {
    if (!MODES.includes(mode)) fail('Choose Cash, UPI or Bank.');
    const r = await d.all('SELECT id FROM payment_accounts WHERE trip_id=? AND kind=?', [tripId, mode]);
    if (!r.length) fail('Payment account missing for this trip.');
    return r[0].id;
  }
  async _fund(d, tripId, sourceType, sourceId, accountId, date, direction, amount) {
    await d.run('DELETE FROM fund_transactions WHERE source_type=? AND source_id=?', [sourceType, sourceId]);
    if (accountId && amount > 0) await d.run('INSERT INTO fund_transactions (id, trip_id, account_id, date, direction, amount_minor, source_type, source_id) VALUES (?,?,?,?,?,?,?,?)',
      [uid(), tripId, accountId, date, direction, amount, sourceType, sourceId]);
  }
  async _memberIn(d, tripId, memberId) {
    const r = await d.all('SELECT id FROM members WHERE id=? AND trip_id=?', [memberId, tripId]);
    if (!r.length) fail('That member is not part of this trip.');
  }

  // ---------- advances ----------
  listAdvances(tripId) {
    return this.read(d => d.all(`SELECT a.*, m.name member_name, p.kind account_kind FROM advances a JOIN members m ON m.id=a.member_id
      JOIN payment_accounts p ON p.id=a.account_id WHERE a.trip_id=? ORDER BY a.date DESC, a.created_at DESC`, [tripId]));
  }
  /** Save one advance, or the same advance for several members (memberIds). */
  async saveAdvance(tripId, a) {
    if (!Number.isInteger(a.amount_minor) || a.amount_minor <= 0) fail('Enter an amount above zero.');
    if (!isDate(a.date)) fail('Enter a valid date.');
    const ids = a.id ? [a.member_id] : (a.member_ids || [a.member_id]).filter(Boolean);
    if (!ids.length) fail('Choose at least one member.');
    return this.tx(async d => {
      const acc = await this._account(d, tripId, a.mode || 'cash'), now = nowIso(), out = [];
      for (const mid of ids) {
        await this._memberIn(d, tripId, mid);
        const id = a.id || uid();
        if (a.id) {
          const o = (await d.all('SELECT * FROM advances WHERE id=? AND trip_id=?', [id, tripId]))[0]; if (!o) fail('Advance not found.', 'notfound');
          await d.run('UPDATE advances SET member_id=?, amount_minor=?, date=?, account_id=?, reference=?, note=?, updated_at=? WHERE id=?', [mid, a.amount_minor, a.date, acc, a.reference || '', a.note || '', now, id]);
          await this._audit(d, tripId, 'advance', id, 'update', o, a);
        } else {
          await d.run('INSERT INTO advances (id, trip_id, member_id, amount_minor, date, account_id, reference, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [id, tripId, mid, a.amount_minor, a.date, acc, a.reference || '', a.note || '', now, now]);
          await this._audit(d, tripId, 'advance', id, 'create', null, { member_id: mid, amount_minor: a.amount_minor });
        }
        await this._fund(d, tripId, 'advance', id, acc, a.date, 'in', a.amount_minor);
        out.push(id);
      }
      return out;
    });
  }
  async deleteAdvance(id) {
    return this.tx(async d => {
      const o = (await d.all('SELECT * FROM advances WHERE id=?', [id]))[0]; if (!o) return;
      await d.run('DELETE FROM fund_transactions WHERE source_type=? AND source_id=?', ['advance', id]);
      await d.run('DELETE FROM advances WHERE id=?', [id]);
      await this._audit(d, o.trip_id, 'advance', id, 'delete', o, null);
    });
  }
  /** Possible duplicate: same member, amount and date. */
  findDuplicateAdvance(tripId, memberId, amount, date, exceptId) {
    return this.read(d => d.all('SELECT * FROM advances WHERE trip_id=? AND member_id=? AND amount_minor=? AND date=? AND id<>?', [tripId, memberId, amount, date, exceptId || '']));
  }

  // ---------- exchange rates ----------
  listRates(tripId) { return this.read(d => d.all('SELECT * FROM exchange_rates WHERE trip_id=? ORDER BY rate_date DESC, created_at DESC', [tripId])); }
  async latestRate(tripId, from) { return this.read(async d => (await d.all('SELECT * FROM exchange_rates WHERE trip_id=? AND from_code=? ORDER BY rate_date DESC, created_at DESC LIMIT 1', [tripId, from]))[0] || null); }
  async saveRate(tripId, r) {
    const t = await this.getTrip(tripId); if (!t) fail('Trip not found.', 'notfound');
    const pr = parseRate(r.rate); if (!pr) fail('Enter an exchange rate above zero (up to 12 decimals).');
    if (!getCurrency(r.from_code) || r.from_code === t.base_currency_code) fail('Choose a different currency from the trip currency.');
    if (!isDate(r.rate_date)) fail('Enter the rate date.');
    return this.tx(async d => {
      const ex = await d.all('SELECT id FROM exchange_rates WHERE trip_id=? AND from_code=? AND rate_date=? AND rate=?', [tripId, r.from_code, r.rate_date, pr.text]);
      if (ex.length) return ex[0].id;
      const id = uid();
      await d.run('INSERT INTO exchange_rates (id, trip_id, from_code, to_code, rate, rate_date, source, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        [id, tripId, r.from_code, t.base_currency_code, pr.text, r.rate_date, 'manual', r.note || '', nowIso()]);
      await this._audit(d, tripId, 'exchange_rate', id, 'create', null, { from: r.from_code, rate: pr.text, date: r.rate_date });
      return id;
    });
  }

  // ---------- expenses ----------
  /** Validate an expense and work out converted amount and shares. Pure apart from reading the trip. */
  prepareExpense(trip, members, e) {
    const base = getCurrency(trip.base_currency_code), digits = trip.currency_decimal_places;
    const oc = getCurrency(e.original_currency_code || trip.base_currency_code); if (!oc) fail('Choose a valid currency.');
    if (!Number.isInteger(e.original_amount_minor) || e.original_amount_minor <= 0) fail('Enter an amount above zero.');
    if (!isDate(e.date)) fail('Enter a valid date.');
    let rate = '1', converted = e.original_amount_minor, source = 'base', rateDate = null;
    if (oc.code !== base.code) {
      const pr = parseRate(e.exchange_rate); if (!pr) fail(`Enter the exchange rate: ${base.code} per 1 ${oc.code}.`);
      if (!e.rate_approved) fail('Confirm the exchange rate before saving.', 'rate_unapproved');
      rate = pr.text; converted = convertMinor(e.original_amount_minor, oc.digits, pr, digits);
      if (!(converted > 0)) fail('The converted amount is zero. Check the exchange rate.');
      source = e.exchange_rate_source === 'saved' ? 'saved' : 'manual'; rateDate = e.exchange_rate_date || e.date;
      if (!isDate(rateDate)) fail('Enter the exchange-rate date.');
    }
    const memberIds = new Set(members.map(m => m.id));
    const inc = (e.included || []).filter(id => memberIds.has(id));
    if (!inc.length) fail('Tick at least one member to share this expense.');
    const mode = e.split_mode || 'equal';
    let shares;
    if (mode === 'equal') shares = allocate(converted, inc.map(() => 1)).map((s, i) => ({ member_id: inc[i], units: null, exact_minor: null, share_minor: s }));
    else if (mode === 'units') {
      const w = inc.map(id => { const u = parseUnits(e.units?.[id] ?? '1'); if (u === null) fail('Units must be numbers like 1, 0.5 or 1.25.'); return u; });
      if (!w.some(x => x > 0)) fail('Give at least one ticked member units above zero.');
      shares = allocate(converted, w).map((s, i) => ({ member_id: inc[i], units: String(e.units?.[inc[i]] ?? '1'), exact_minor: null, share_minor: s }));
    } else if (mode === 'exact') {
      shares = inc.map(id => { const v = e.exact?.[id]; if (!Number.isInteger(v) || v < 0) fail('Enter an amount for every ticked member.'); return { member_id: id, units: null, exact_minor: v, share_minor: v }; });
      const s = shares.reduce((a, x) => a + x.share_minor, 0);
      if (s !== converted) fail(`Exact amounts must add up to the expense total in ${base.code}.`, 'exact_mismatch');
    } else fail('Unknown split type.');
    const kind = e.kind === 'income' ? 'income' : 'expense';
    let payers = null;
    if (e.paid_by_type === 'multi') {
      if (kind === 'income') fail('Income can be received by one person or the fund only.');
      if (oc.code !== base.code) fail(`Several payers works with amounts in ${base.code} only.`);
      const L = (e.payers || []).filter(x => x && x.amount_minor);
      if (L.length < 2) fail('Enter the amount for at least two payers, or choose a single payer.');
      const seen = new Set();
      for (const x of L) {
        if (!Number.isInteger(x.amount_minor) || x.amount_minor <= 0) fail('Each payer amount must be above zero.');
        const k = x.type === 'fund' ? '#fund' : x.member_id;
        if (x.type !== 'fund' && !memberIds.has(x.member_id)) fail('A payer is not part of this trip.');
        if (seen.has(k)) fail('The same payer is listed twice.'); seen.add(k);
      }
      const sum = L.reduce((a, x) => a + x.amount_minor, 0);
      if (sum !== converted) fail(`The payers' amounts must add up to the bill (${sum} vs ${converted}).`, 'payers_mismatch');
      if (!L.some(x => x.type !== 'fund')) fail('Choose at least one member among the payers.');
      payers = L.map(x => ({ type: x.type === 'fund' ? 'fund' : 'member', member_id: x.type === 'fund' ? null : x.member_id, amount_minor: x.amount_minor }));
    }
    else if (e.paid_by_type === 'member') { if (!memberIds.has(e.paid_by_member_id)) fail(kind === 'income' ? 'Choose who received it.' : 'Choose who paid.'); }
    else if (e.paid_by_type !== 'fund') fail('Choose who paid.');
    return { converted, rate, source, rateDate, shares, mode, oc, kind, payers };
  }

  async saveExpense(tripId, e) {
    const trip = await this.getTrip(tripId); if (!trip) fail('Trip not found.', 'notfound');
    const members = await this.listMembers(tripId);
    const p = this.prepareExpense(trip, members, e);
    if (e.legacy_shares) p.shares = e.legacy_shares; // migration keeps historical shares exactly
    return this.tx(async d => {
      const now = nowIso(), id = e.id || uid();
      const fundPart = p.payers ? (p.payers.find(x => x.type === 'fund')?.amount_minor || 0) : e.paid_by_type === 'fund' ? p.converted : 0;
      const mode = fundPart ? (MODES.includes(e.payment_mode) ? e.payment_mode : 'cash') : (e.payment_mode || 'cash');
      const acc = fundPart ? await this._account(d, tripId, mode) : null;
      // several payers: stored as a member-paid row (first member) plus the expense_payers lines
      const pbType = p.payers ? 'member' : e.paid_by_type, pbMember = p.payers ? p.payers.find(x => x.type === 'member').member_id : e.paid_by_type === 'member' ? e.paid_by_member_id : null;
      let cat = e.category_id;
      if (!cat || !(await d.all('SELECT id FROM categories WHERE id=?', [cat])).length) cat = 'cat-other';
      const vals = [e.date, cat, e.description || '', pbType, pbMember, acc, mode, e.reference || '', e.notes || '', p.mode,
        e.original_amount_minor, p.oc.code, p.rate, p.converted, p.rateDate, p.source, p.kind, now];
      let before = null;
      if (e.id) {
        before = (await d.all('SELECT * FROM expenses WHERE id=? AND trip_id=?', [id, tripId]))[0]; if (!before) fail('Expense not found.', 'notfound');
        await d.run(`UPDATE expenses SET date=?, category_id=?, description=?, paid_by_type=?, paid_by_member_id=?, account_id=?, payment_mode=?, reference=?, notes=?, split_mode=?,
          original_amount_minor=?, original_currency_code=?, exchange_rate=?, converted_amount_minor=?, exchange_rate_date=?, exchange_rate_source=?, kind=?, updated_at=? WHERE id=?`, [...vals, id]);
        await d.run('DELETE FROM expense_shares WHERE expense_id=?', [id]);
        await d.run('DELETE FROM expense_payers WHERE expense_id=?', [id]);
      } else {
        await d.run(`INSERT INTO expenses (date, category_id, description, paid_by_type, paid_by_member_id, account_id, payment_mode, reference, notes, split_mode,
          original_amount_minor, original_currency_code, exchange_rate, converted_amount_minor, exchange_rate_date, exchange_rate_source, kind, updated_at, id, trip_id, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [...vals, id, tripId, now]);
      }
      if (e.recurring_id !== undefined) await d.run('UPDATE expenses SET recurring_id=? WHERE id=?', [e.recurring_id || null, id]);
      for (const s of p.shares) await d.run('INSERT INTO expense_shares (expense_id, member_id, units, exact_minor, share_minor) VALUES (?,?,?,?,?)', [id, s.member_id, s.units, s.exact_minor, s.share_minor]);
      for (const x of p.payers || []) await d.run('INSERT INTO expense_payers (expense_id, payer_type, member_id, amount_minor) VALUES (?,?,?,?)', [id, x.type, x.member_id, x.amount_minor]);
      await this._fund(d, tripId, 'expense', id, acc, e.date, p.kind === 'income' ? 'in' : 'out', fundPart);
      if (p.source === 'manual' && !e.legacy_shares) {
        const ex = await d.all('SELECT id FROM exchange_rates WHERE trip_id=? AND from_code=? AND rate=? AND rate_date=?', [tripId, p.oc.code, p.rate, p.rateDate]);
        if (!ex.length) await d.run('INSERT INTO exchange_rates (id, trip_id, from_code, to_code, rate, rate_date, source, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          [uid(), tripId, p.oc.code, trip.base_currency_code, p.rate, p.rateDate, 'manual', 'Saved with an expense', now]);
      }
      await this._audit(d, tripId, 'expense', id, e.id ? 'update' : 'create', before, { amount: p.converted, currency: p.oc.code, original: e.original_amount_minor, rate: p.rate, shares: p.shares.length });
      return id;
    });
  }

  async deleteExpense(id) {
    return this.tx(async d => {
      const o = (await d.all('SELECT * FROM expenses WHERE id=?', [id]))[0]; if (!o) return [];
      const files = (await d.all('SELECT file_name FROM expense_receipts WHERE expense_id=?', [id])).map(r => r.file_name);
      const shares = await d.all('SELECT * FROM expense_shares WHERE expense_id=?', [id]);
      await d.run('DELETE FROM fund_transactions WHERE source_type=? AND source_id=?', ['expense', id]);
      await d.run('DELETE FROM expenses WHERE id=?', [id]);
      await this._audit(d, o.trip_id, 'expense', id, 'delete', { ...o, shares }, null);
      return files;
    });
  }
  findDuplicateExpense(tripId, e) {
    return this.read(d => d.all(`SELECT * FROM expenses WHERE trip_id=? AND date=? AND original_amount_minor=? AND original_currency_code=? AND lower(description)=lower(?) AND id<>?`,
      [tripId, e.date, e.original_amount_minor, e.original_currency_code, e.description || '', e.id || '']));
  }

  // ---------- recurring expenses ----------
  /** Add n periods to an ISO date. Monthly keeps the anchor day, clamped to the month's length (31 Jan -> 28 Feb). */
  static addPeriod(iso, frequency, n, anchorDay) {
    const [y, m, d] = iso.split('-').map(Number);
    if (frequency === 'monthly') {
      const t = new Date(Date.UTC(y, m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
      t.setUTCDate(Math.min(anchorDay || d, last)); return t.toISOString().slice(0, 10);
    }
    const t = new Date(Date.UTC(y, m - 1, d + n * (frequency === 'weekly' ? 7 : 1))); return t.toISOString().slice(0, 10);
  }
  static templateOf(e) {
    const { id, date, legacy_shares, recurring_id, ...t } = e;
    if (t.original_currency_code && t.exchange_rate && t.rate_approved) t.exchange_rate_source = 'saved';
    return t;
  }
  /** Make an expense repeat. The first occurrence is the expense itself (firstExpenseId, dated startDate). */
  async createRecurring(tripId, { template, frequency, interval_n = 1, start_date, end_date = null, first_expense_id = null }) {
    if (!['daily', 'weekly', 'monthly'].includes(frequency)) fail('Choose how often it repeats.');
    if (!isDate(start_date)) fail('Enter a valid start date.');
    if (end_date && (!isDate(end_date) || end_date < start_date)) fail('The repeat end date is before the start date.');
    const trip = await this.getTrip(tripId); if (!trip) fail('Trip not found.', 'notfound');
    this.prepareExpense(trip, await this.listMembers(tripId), { ...template, date: start_date }); // validates the template
    const anchor = +start_date.slice(8, 10), next = Store.addPeriod(start_date, frequency, interval_n, anchor);
    return this.tx(async d => {
      const id = uid(), now = nowIso();
      await d.run(`INSERT INTO recurring_expenses (id, trip_id, template_json, frequency, interval_n, anchor_date, next_date, end_date, active, generated_count, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,1,0,?,?)`, [id, tripId, JSON.stringify(Store.templateOf(template)), frequency, interval_n, start_date, next, end_date, now, now]);
      if (first_expense_id) await d.run('UPDATE expenses SET recurring_id=? WHERE id=? AND trip_id=?', [id, first_expense_id, tripId]);
      await this._audit(d, tripId, 'recurring', id, 'create', null, { frequency, start_date, end_date });
      return id;
    });
  }
  async listRecurring(tripId) {
    const rows = await this.read(d => d.all(`SELECT r.*, (SELECT COUNT(*) FROM expenses e WHERE e.recurring_id=r.id) expense_count FROM recurring_expenses r WHERE r.trip_id=? ORDER BY r.active DESC, r.next_date`, [tripId]));
    return rows.map(r => ({ ...r, template: JSON.parse(r.template_json) }));
  }
  async getRecurring(id) { const r = await this.read(async d => (await d.all('SELECT * FROM recurring_expenses WHERE id=?', [id]))[0]); return r ? { ...r, template: JSON.parse(r.template_json) } : null; }
  async stopRecurring(id, reason = 'Stopped by you') {
    return this.tx(async d => { const r = (await d.all('SELECT * FROM recurring_expenses WHERE id=?', [id]))[0]; if (!r) return;
      await d.run('UPDATE recurring_expenses SET active=0, stop_reason=?, updated_at=? WHERE id=?', [reason, nowIso(), id]);
      await this._audit(d, r.trip_id, 'recurring', id, 'stop', null, { reason }); });
  }
  async deleteRecurring(id) {
    return this.tx(async d => { const r = (await d.all('SELECT * FROM recurring_expenses WHERE id=?', [id]))[0]; if (!r) return;
      await d.run('UPDATE expenses SET recurring_id=NULL WHERE recurring_id=?', [id]);
      await d.run('DELETE FROM recurring_expenses WHERE id=?', [id]);
      await this._audit(d, r.trip_id, 'recurring', id, 'delete', r, null); });
  }
  /** Create every occurrence that is due up to `today`. Already created ones are never repeated. Returns what was added. */
  async generateDue(today, limit = 400) {
    const due = await this.read(d => d.all(`SELECT r.*, t.status trip_status FROM recurring_expenses r JOIN trips t ON t.id=r.trip_id WHERE r.active=1 AND r.next_date <= ?`, [today]));
    const out = [];
    for (const r of due) {
      if (r.trip_status !== 'active') continue;
      const tpl = JSON.parse(r.template_json), anchor = +r.anchor_date.slice(8, 10);
      let next = r.next_date, n = 0, stop = '';
      const k0 = Math.round(r.generated_count);
      while (next <= today && out.length < limit) {
        if (r.end_date && next > r.end_date) { stop = 'Ended'; break; }
        const dup = await this.read(d => d.all('SELECT id FROM expenses WHERE recurring_id=? AND date=?', [r.id, next]));
        if (!dup.length) {
          try { await this.saveExpense(r.trip_id, { ...tpl, date: next, recurring_id: r.id }); out.push({ trip_id: r.trip_id, date: next, description: tpl.description }); n++; }
          catch (e) { stop = 'Could not add: ' + e.message; break; }
        }
        // step from the anchor so monthly dates stay on the same day
        const steps = Math.round(this._stepsBetween(r, next)) + 1;
        next = Store.addPeriod(r.anchor_date, r.frequency, steps * r.interval_n, anchor);
      }
      if (!stop && r.end_date && next > r.end_date) stop = 'Ended';
      await this.tx(d => d.run('UPDATE recurring_expenses SET next_date=?, generated_count=?, active=?, stop_reason=?, updated_at=? WHERE id=?',
        [next, k0 + n, stop ? 0 : 1, stop, nowIso(), r.id]));
    }
    return out;
  }
  _stepsBetween(r, date) {
    const a = Date.parse(r.anchor_date + 'T00:00:00Z'), b = Date.parse(date + 'T00:00:00Z');
    if (r.frequency === 'monthly') { const [ay, am] = r.anchor_date.split('-').map(Number), [by, bm] = date.split('-').map(Number); return ((by - ay) * 12 + (bm - am)) / r.interval_n; }
    return (b - a) / 86400000 / (r.frequency === 'weekly' ? 7 : 1) / r.interval_n;
  }

  // ---------- receipts ----------
  listReceipts(expenseId) { return this.read(d => d.all('SELECT * FROM expense_receipts WHERE expense_id=? ORDER BY created_at', [expenseId])); }
  async addReceipt(expenseId, r) {
    return this.tx(async d => {
      const e = (await d.all('SELECT trip_id FROM expenses WHERE id=?', [expenseId]))[0]; if (!e) fail('Expense not found.', 'notfound');
      const id = uid();
      await d.run('INSERT INTO expense_receipts (id, expense_id, file_name, mime, size_bytes, created_at) VALUES (?,?,?,?,?,?)', [id, expenseId, r.file_name, r.mime || 'image/jpeg', r.size_bytes || 0, nowIso()]);
      await this._audit(d, e.trip_id, 'receipt', id, 'create', null, { expense_id: expenseId, file: r.file_name });
      return id;
    });
  }
  async deleteReceipt(id) {
    return this.tx(async d => {
      const r = (await d.all('SELECT r.*, e.trip_id FROM expense_receipts r JOIN expenses e ON e.id=r.expense_id WHERE r.id=?', [id]))[0]; if (!r) return null;
      await d.run('DELETE FROM expense_receipts WHERE id=?', [id]);
      await this._audit(d, r.trip_id, 'receipt', id, 'delete', r, null);
      return r.file_name;
    });
  }
  allReceiptFiles() { return this.read(async d => (await d.all('SELECT file_name FROM expense_receipts')).map(r => r.file_name)); }

  // ---------- settlements ----------
  listSettlements(tripId) {
    return this.read(d => d.all(`SELECT s.*, m.name member_name, p.kind account_kind, (SELECT r.id FROM settlements r WHERE r.reverses_id=s.id) reversed_by
      FROM settlements s JOIN members m ON m.id=s.member_id JOIN payment_accounts p ON p.id=s.account_id WHERE s.trip_id=? ORDER BY s.date DESC, s.created_at DESC`, [tripId]));
  }
  async addSettlement(tripId, s) {
    if (!['member_to_organiser', 'organiser_to_member'].includes(s.direction)) fail('Choose who paid whom.');
    if (!Number.isInteger(s.amount_minor) || s.amount_minor <= 0) fail('Enter an amount above zero.');
    if (!isDate(s.date)) fail('Enter a valid date.');
    return this.tx(async d => {
      await this._memberIn(d, tripId, s.member_id);
      const m = (await d.all('SELECT is_organiser FROM members WHERE id=?', [s.member_id]))[0];
      if (m.is_organiser) fail('The organiser does not settle with their own fund.');
      const acc = await this._account(d, tripId, s.mode || 'cash'), id = uid();
      await d.run('INSERT INTO settlements (id, trip_id, member_id, direction, amount_minor, date, account_id, reference, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [id, tripId, s.member_id, s.direction, s.amount_minor, s.date, acc, s.reference || '', s.note || '', nowIso()]);
      await this._fund(d, tripId, 'settlement', id, acc, s.date, s.direction === 'member_to_organiser' ? 'in' : 'out', s.amount_minor);
      await this._audit(d, tripId, 'settlement', id, 'create', null, s);
      return id;
    });
  }
  /** Reverse a settlement by adding an opposite entry. The original is never edited or deleted. */
  async reverseSettlement(id, { date, note } = {}) {
    return this.tx(async d => {
      const o = (await d.all('SELECT * FROM settlements WHERE id=?', [id]))[0]; if (!o) fail('Settlement not found.', 'notfound');
      if (o.reverses_id) fail('A reversal cannot itself be reversed. Record a new settlement instead.');
      if ((await d.all('SELECT id FROM settlements WHERE reverses_id=?', [id])).length) fail('This settlement is already reversed.');
      const rid = uid(), dt = date && isDate(date) ? date : o.date;
      await d.run('INSERT INTO settlements (id, trip_id, member_id, direction, amount_minor, date, account_id, reference, note, reverses_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [rid, o.trip_id, o.member_id, o.direction, o.amount_minor, dt, o.account_id, o.reference, note || 'Reversal of an incorrect entry', id, nowIso()]);
      await this._fund(d, o.trip_id, 'settlement', rid, o.account_id, dt, o.direction === 'member_to_organiser' ? 'out' : 'in', o.amount_minor);
      await this._audit(d, o.trip_id, 'settlement', rid, 'reverse', o, { reverses_id: id });
      return rid;
    });
  }

  // ---------- snapshot & reports ----------
  async snapshot(tripId) {
    return this.read(async d => {
      const trip = (await d.all('SELECT * FROM trips WHERE id=?', [tripId]))[0]; if (!trip) fail('Trip not found.', 'notfound');
      const members = await d.all('SELECT * FROM members WHERE trip_id=? ORDER BY is_organiser DESC, name COLLATE NOCASE', [tripId]);
      const accounts = await d.all('SELECT * FROM payment_accounts WHERE trip_id=? ORDER BY kind', [tripId]);
      const advances = await d.all(`SELECT a.*, p.kind account_kind, m.name member_name FROM advances a JOIN payment_accounts p ON p.id=a.account_id JOIN members m ON m.id=a.member_id WHERE a.trip_id=? ORDER BY a.date, a.created_at`, [tripId]);
      const expenses = await d.all(`SELECT e.*, c.name category_name, (SELECT COUNT(*) FROM expense_receipts r WHERE r.expense_id=e.id) receipt_count FROM expenses e JOIN categories c ON c.id=e.category_id WHERE e.trip_id=? ORDER BY e.date, e.created_at`, [tripId]);
      const shares = await d.all('SELECT s.* FROM expense_shares s JOIN expenses e ON e.id=s.expense_id WHERE e.trip_id=?', [tripId]);
      const byExp = new Map(); for (const s of shares) { if (!byExp.has(s.expense_id)) byExp.set(s.expense_id, []); byExp.get(s.expense_id).push(s); }
      for (const e of expenses) e.shares = byExp.get(e.id) || [];
      const payers = await d.all('SELECT p.* FROM expense_payers p JOIN expenses e ON e.id=p.expense_id WHERE e.trip_id=? ORDER BY p.id', [tripId]);
      const byP = new Map(); for (const x of payers) { if (!byP.has(x.expense_id)) byP.set(x.expense_id, []); byP.get(x.expense_id).push(x); }
      for (const e of expenses) e.payers = byP.get(e.id) || [];
      const settlements = await d.all(`SELECT s.*, p.kind account_kind, m.name member_name FROM settlements s JOIN payment_accounts p ON p.id=s.account_id JOIN members m ON m.id=s.member_id WHERE s.trip_id=? ORDER BY s.date, s.created_at`, [tripId]);
      const legacyFlags = await d.all('SELECT * FROM legacy_settled_flags WHERE trip_id=?', [tripId]);
      return { trip, members, accounts, advances, expenses, settlements, legacyFlags };
    });
  }
  async compute(tripId) { const s = await this.snapshot(tripId); return { snap: s, calc: computeTrip(s) }; }
  async statement(tripId, memberId) { const s = await this.snapshot(tripId); return memberStatement(s, memberId); }

  /** Totals across trips, grouped by currency (never adding different currencies together). */
  async dashboard() {
    const trips = await this.listTrips(), byCur = new Map(), recent = [];
    for (const t of trips) {
      const { snap, calc } = await this.compute(t.id);
      const k = t.base_currency_code;
      if (!byCur.has(k)) byCur.set(k, { currency: k, trips: 0, active: 0, members: 0, advances: 0, expenses: 0, outstanding: 0, refundable: 0, cash: 0 });
      const g = byCur.get(k); g.trips++; if (t.status === 'active') g.active++; g.members += snap.members.length;
      g.advances += calc.totals.advances; g.expenses += calc.totals.expenses; g.outstanding += calc.totals.outstanding; g.refundable += calc.totals.refundable; g.cash += calc.totals.cash;
      for (const a of snap.advances) recent.push({ trip: t, kind: 'advance', date: a.date, at: a.created_at, text: `Advance from ${a.member_name}`, amount: a.amount_minor });
      for (const e of snap.expenses) recent.push({ trip: t, kind: 'expense', date: e.date, at: e.created_at, text: e.description || e.category_name, amount: e.converted_amount_minor, id: e.id });
      for (const s of snap.settlements) recent.push({ trip: t, kind: 'settlement', date: s.date, at: s.created_at, text: `${s.reverses_id ? 'Reversal · ' : ''}${s.direction === 'member_to_organiser' ? 'Received from' : 'Refunded to'} ${s.member_name}`, amount: s.amount_minor });
    }
    recent.sort((a, b) => b.at.localeCompare(a.at));
    return { trips, totalTrips: trips.length, activeTrips: trips.filter(t => t.status === 'active').length, byCurrency: [...byCur.values()], recent: recent.slice(0, 12) };
  }

  auditLog(tripId, limit = 200) { return this.read(d => d.all('SELECT * FROM audit_logs WHERE trip_id=? ORDER BY id DESC LIMIT ?', [tripId, limit])); }
  backupHistory(limit = 30) { return this.read(d => d.all('SELECT * FROM backup_history ORDER BY id DESC LIMIT ?', [limit])); }
  async logBackup(b) { return this.tx(d => d.run('INSERT INTO backup_history (at, kind, location, file_name, size_bytes, status, error, manifest_json) VALUES (?,?,?,?,?,?,?,?)', [b.at || nowIso(), b.kind, b.location || '', b.file_name || '', b.size_bytes || 0, b.status, b.error || '', b.manifest ? JSON.stringify(b.manifest) : null])); }

  /** Row counts and money totals, used for backup manifests and restore previews. */
  async stats() {
    return this.read(async d => {
      const one = async sql => (await d.all(sql))[0];
      const counts = await one(`SELECT (SELECT COUNT(*) FROM trips) trips, (SELECT COUNT(*) FROM members) members, (SELECT COUNT(*) FROM advances) advances,
        (SELECT COUNT(*) FROM expenses) expenses, (SELECT COUNT(*) FROM settlements) settlements, (SELECT COUNT(*) FROM expense_receipts) receipts`);
      const totals = await d.all(`SELECT t.base_currency_code currency, COALESCE((SELECT SUM(amount_minor) FROM advances a WHERE a.trip_id=t.id),0) advances,
        COALESCE((SELECT SUM(converted_amount_minor) FROM expenses e WHERE e.trip_id=t.id AND e.kind='expense'),0) expenses FROM trips t`);
      const byCur = {};
      for (const r of totals) { byCur[r.currency] ??= { advances: 0, expenses: 0 }; byCur[r.currency].advances += r.advances; byCur[r.currency].expenses += r.expenses; }
      return { counts, totals: byCur, schema_version: (await one('SELECT MAX(version) v FROM schema_migrations')).v };
    });
  }

  /** Logical export of every table (used by tests and as a JSON fallback). */
  async exportAll() {
    const tables = ['app_settings', 'categories', 'trips', 'members', 'payment_accounts', 'advances', 'expenses', 'expense_shares', 'settlements', 'fund_transactions',
      'expense_receipts', 'expense_payers', 'exchange_rates', 'recurring_expenses', 'audit_logs', 'backup_history', 'legacy_imports', 'legacy_settled_flags'];
    return this.read(async d => { const out = { format: 'tripsplitter-db-json', schema_version: SCHEMA_VERSION, exported_at: nowIso(), tables: {} }; for (const t of tables) out.tables[t] = await d.all(`SELECT * FROM ${t}`); return out; });
  }
}

export { toMinor };
