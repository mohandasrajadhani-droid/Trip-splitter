// Database drivers with one small async interface:
//   exec(sql)            run several statements, no parameters
//   run(sql, params)     one statement, returns { changes }
//   all(sql, params)     rows as plain objects
//   begin() / commit() / rollback()
// The Store wraps every call in a single queue, so transactions never interleave.

/** sql.js driver: used by automated tests and by the browser preview of the app. */
export async function sqljsDriver({ initSqlJs, bytes = null, locateFile, onChange } = {}) {
  const SQL = await initSqlJs(locateFile ? { locateFile } : undefined);
  const db = bytes ? new SQL.Database(bytes) : new SQL.Database();
  let inTx = false;
  const changed = () => { if (!inTx && onChange) onChange(db.export()); };
  const d = {
    kind: 'sqljs',
    async exec(sql) { db.exec(sql); changed(); },
    async run(sql, params = []) {
      db.run(sql, params.map(v => (v === undefined ? null : v)));
      const changes = db.getRowsModified(); changed(); return { changes };
    },
    async all(sql, params = []) {
      const st = db.prepare(sql); const out = [];
      try { st.bind(params.map(v => (v === undefined ? null : v))); while (st.step()) out.push(st.getAsObject()); }
      finally { st.free(); }
      return out;
    },
    async begin() { db.exec('BEGIN'); inTx = true; },
    async commit() { db.exec('COMMIT'); inTx = false; changed(); },
    async rollback() { try { db.exec('ROLLBACK'); } finally { inTx = false; } },
    async close() { db.close(); },
    exportBytes: () => db.export()
  };
  await d.exec('PRAGMA foreign_keys = ON;');
  return d;
}

/** Native SQLite driver (Android) through @capacitor-community/sqlite. */
export async function nativeDriver({ CapacitorSQLite, SQLiteConnection, name = 'tripsplitter' }) {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  try { await sqlite.checkConnectionsConsistency(); } catch { /* none open yet */ }
  const exists = (await sqlite.isConnection(name, false)).result;
  const conn = exists ? await sqlite.retrieveConnection(name, false) : await sqlite.createConnection(name, false, 'no-encryption', 1, false);
  await conn.open();
  const d = {
    kind: 'native', name,
    async exec(sql) { await conn.execute(sql, false); },
    async run(sql, params = []) { const r = await conn.run(sql, params.map(v => (v === undefined ? null : v)), false); return { changes: r?.changes?.changes ?? 0 }; },
    async all(sql, params = []) { const r = await conn.query(sql, params.map(v => (v === undefined ? null : v))); return r?.values || []; },
    async begin() { await conn.beginTransaction(); },
    async commit() { await conn.commitTransaction(); },
    async rollback() { try { await conn.rollbackTransaction(); } catch { /* nothing active */ } },
    async close() { try { await conn.close(); } catch { } try { await sqlite.closeConnection(name, false); } catch { } }
  };
  await d.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE;');
  return d;
}
