// Database schema as numbered migrations. Never edit an applied migration: add a new one.
// All money columns ending in _minor are integers in the currency's minor unit.

export const MIGRATIONS = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);

CREATE TABLE currencies (
  code TEXT PRIMARY KEY CHECK (length(code) = 3),
  numeric_code TEXT, name TEXT NOT NULL,
  minor_units INTEGER NOT NULL CHECK (minor_units BETWEEN 0 AND 4),
  symbol TEXT NOT NULL, countries TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  is_system INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE trips (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, destination TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  start_date TEXT, end_date TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','archived')),
  base_currency_code TEXT NOT NULL REFERENCES currencies(code),
  currency_symbol TEXT NOT NULL, currency_decimal_places INTEGER NOT NULL CHECK (currency_decimal_places BETWEEN 0 AND 4),
  legacy_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_trips_legacy ON trips(legacy_id) WHERE legacy_id IS NOT NULL;

CREATE TABLE members (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', phone_norm TEXT NOT NULL DEFAULT '',
  is_organiser INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_members_name ON members(trip_id, name COLLATE NOCASE);
CREATE UNIQUE INDEX ux_members_phone ON members(trip_id, phone_norm) WHERE phone_norm <> '';
CREATE INDEX ix_members_trip ON members(trip_id);

CREATE TABLE payment_accounts (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('cash','upi','bank')), name TEXT NOT NULL,
  UNIQUE (trip_id, kind)
);

CREATE TABLE advances (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  date TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES payment_accounts(id),
  reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX ix_adv_trip ON advances(trip_id, date);
CREATE INDEX ix_adv_member ON advances(member_id);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  date TEXT NOT NULL, category_id TEXT NOT NULL REFERENCES categories(id),
  description TEXT NOT NULL DEFAULT '',
  paid_by_type TEXT NOT NULL CHECK (paid_by_type IN ('fund','member')),
  paid_by_member_id TEXT REFERENCES members(id),
  account_id TEXT REFERENCES payment_accounts(id),
  payment_mode TEXT NOT NULL DEFAULT 'cash' CHECK (payment_mode IN ('cash','upi','bank','card','other')),
  reference TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  split_mode TEXT NOT NULL CHECK (split_mode IN ('equal','units','exact')),
  original_amount_minor INTEGER NOT NULL CHECK (original_amount_minor > 0),
  original_currency_code TEXT NOT NULL REFERENCES currencies(code),
  exchange_rate TEXT NOT NULL DEFAULT '1',
  converted_amount_minor INTEGER NOT NULL CHECK (converted_amount_minor > 0),
  exchange_rate_date TEXT,
  exchange_rate_source TEXT NOT NULL DEFAULT 'base' CHECK (exchange_rate_source IN ('base','manual','saved')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((paid_by_type = 'fund' AND paid_by_member_id IS NULL AND account_id IS NOT NULL)
      OR (paid_by_type = 'member' AND paid_by_member_id IS NOT NULL))
);
CREATE INDEX ix_exp_trip ON expenses(trip_id, date);

CREATE TABLE expense_shares (
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  units TEXT, exact_minor INTEGER,
  share_minor INTEGER NOT NULL CHECK (share_minor >= 0),
  PRIMARY KEY (expense_id, member_id)
);
CREATE INDEX ix_shares_member ON expense_shares(member_id);

CREATE TABLE settlements (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  direction TEXT NOT NULL CHECK (direction IN ('member_to_organiser','organiser_to_member')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  date TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES payment_accounts(id),
  reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  reverses_id TEXT UNIQUE REFERENCES settlements(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ix_set_trip ON settlements(trip_id, date);
CREATE INDEX ix_set_member ON settlements(member_id);

CREATE TABLE fund_transactions (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES payment_accounts(id),
  date TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  source_type TEXT NOT NULL CHECK (source_type IN ('advance','expense','settlement')),
  source_id TEXT NOT NULL, UNIQUE (source_type, source_id)
);
CREATE INDEX ix_fund_trip ON fund_transactions(trip_id, account_id);

CREATE TABLE expense_receipts (
  id TEXT PRIMARY KEY, expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL, mime TEXT NOT NULL DEFAULT 'image/jpeg', size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX ix_receipts_exp ON expense_receipts(expense_id);

CREATE TABLE exchange_rates (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  from_code TEXT NOT NULL REFERENCES currencies(code), to_code TEXT NOT NULL REFERENCES currencies(code),
  rate TEXT NOT NULL, rate_date TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX ix_rates_trip ON exchange_rates(trip_id, from_code, rate_date);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, trip_id TEXT,
  entity TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL,
  before_json TEXT, after_json TEXT
);
CREATE INDEX ix_audit_trip ON audit_logs(trip_id, at);

CREATE TABLE backup_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('manual','auto','safety')),
  location TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('ok','failed')), error TEXT NOT NULL DEFAULT '', manifest_json TEXT
);

CREATE TABLE legacy_imports (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, source TEXT NOT NULL,
  original_json TEXT NOT NULL, report_json TEXT NOT NULL
);

CREATE TABLE legacy_settled_flags (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  balance_minor INTEGER NOT NULL, PRIMARY KEY (trip_id, member_id)
);
`
  },
  {
    version: 2,
    name: 'recurring expenses',
    sql: `
CREATE TABLE recurring_expenses (
  id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  template_json TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily','weekly','monthly')),
  interval_n INTEGER NOT NULL DEFAULT 1 CHECK (interval_n BETWEEN 1 AND 365),
  anchor_date TEXT NOT NULL, next_date TEXT NOT NULL, end_date TEXT,
  active INTEGER NOT NULL DEFAULT 1, generated_count INTEGER NOT NULL DEFAULT 0, stop_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX ix_recurring_trip ON recurring_expenses(trip_id, active, next_date);
ALTER TABLE expenses ADD COLUMN recurring_id TEXT REFERENCES recurring_expenses(id) ON DELETE SET NULL;
`
  },
  {
    version: 3,
    name: 'member photos',
    sql: `ALTER TABLE members ADD COLUMN photo_file TEXT NOT NULL DEFAULT '';`
  },
  {
    version: 4,
    name: 'several payers, income entries, default member weights',
    sql: `
CREATE TABLE expense_payers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  payer_type TEXT NOT NULL CHECK (payer_type IN ('fund','member')),
  member_id TEXT REFERENCES members(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  CHECK ((payer_type = 'fund' AND member_id IS NULL) OR (payer_type = 'member' AND member_id IS NOT NULL))
);
CREATE UNIQUE INDEX ux_payers ON expense_payers(expense_id, COALESCE(member_id, '#fund'));
CREATE INDEX ix_payers_member ON expense_payers(member_id);
ALTER TABLE expenses ADD COLUMN kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','income'));
ALTER TABLE members ADD COLUMN default_units TEXT NOT NULL DEFAULT '1';
`
  },
  {
    version: 5,
    name: 'trip cover photo',
    sql: `
ALTER TABLE trips ADD COLUMN cover_file TEXT NOT NULL DEFAULT '';
`
  }
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export const DEFAULT_CATEGORIES = ['Travel', 'Fuel', 'Food', 'Stay', 'Tickets', 'Shopping', 'Other'];
