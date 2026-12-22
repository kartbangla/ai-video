import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';

if (config.dbPath !== ':memory:') mkdirSync(dirname(config.dbPath), { recursive: true });
export const db = new DatabaseSync(config.dbPath);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  assistant_name TEXT NOT NULL DEFAULT 'মিতা',
  delay_seconds INTEGER NOT NULL DEFAULT 10,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  retry_minutes INTEGER NOT NULL DEFAULT 15,
  delivery_info TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  call_mode TEXT NOT NULL DEFAULT 'test',
  live_approved INTEGER NOT NULL DEFAULT 0,
  inbound_number TEXT UNIQUE,
  api_key_hash TEXT UNIQUE, api_key_hint TEXT,
  signing_secret TEXT NOT NULL,
  webhook_url TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id TEXT REFERENCES stores(id) ON DELETE SET NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL, price INTEGER NOT NULL, info TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  external_id TEXT, source TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL,
  -- money is in poisha; adjustment covers shipping, discount and tax
  adjustment INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL, status_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE (store_id, external_id), UNIQUE (store_id, number)
);
CREATE INDEX IF NOT EXISTS orders_recent ON orders (store_id, created_at DESC);
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  direction TEXT NOT NULL, mode TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL, outcome TEXT, engine TEXT,
  state TEXT NOT NULL DEFAULT '{}', provider_id TEXT,
  due_at INTEGER NOT NULL, dialed_at INTEGER, answered_at INTEGER, ended_at INTEGER,
  active_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS calls_due ON calls (status, due_at);
CREATE INDEX IF NOT EXISTS calls_order ON calls (order_id);
CREATE INDEX IF NOT EXISTS calls_store ON calls (store_id, created_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  role TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_call ON messages (call_id);
CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  body TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', last_error TEXT,
  due_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries (status, due_at);
`);

const cache = new Map();
const prep = (sql) => {
  if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
  return cache.get(sql);
};
export const one = (sql, ...p) => prep(sql).get(...p);
export const all = (sql, ...p) => prep(sql).all(...p);
export const run = (sql, ...p) => prep(sql).run(...p);

export function insert(table, row) {
  const keys = Object.keys(row);
  run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...Object.values(row));
  return row;
}
export function update(table, id, row) {
  const keys = Object.keys(row);
  return run(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), id);
}
export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
