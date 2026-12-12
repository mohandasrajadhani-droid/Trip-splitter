import initSqlJs from 'sql.js';
import { sqljsDriver } from '../src/db/drivers.js';
import { Store } from '../src/db/store.js';

export async function newStore(bytes) {
  const d = await sqljsDriver({ initSqlJs, bytes });
  const s = new Store(d); await s.init(); s._driver = d; return s;
}
export const today = '2026-12-12';
