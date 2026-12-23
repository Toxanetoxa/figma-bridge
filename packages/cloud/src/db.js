import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

mkdirSync(config.dataDir, { recursive: true });
mkdirSync(join(config.dataDir, "screenshots"), { recursive: true });

export const db = new DatabaseSync(join(config.dataDir, "cloud.sqlite"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free', plan_expires_at TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, key_prefix TEXT NOT NULL,
    key_hash TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS commands (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, api_key_id TEXT, kind TEXT NOT NULL,
    payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', result TEXT, error TEXT,
    created_at TEXT NOT NULL, completed_at TEXT, screenshot TEXT
  );
  CREATE TABLE IF NOT EXISTS usage_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, plan TEXT, amount_cents INTEGER NOT NULL,
    reference TEXT UNIQUE NOT NULL, memo TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    tx_signature TEXT, created_at TEXT NOT NULL, paid_at TEXT
  );
  CREATE TABLE IF NOT EXISTS llm_settings (
    user_id TEXT PRIMARY KEY, base_url TEXT NOT NULL, model TEXT NOT NULL, api_key_enc TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS commands_queue_idx ON commands (user_id, status, created_at);
  CREATE TABLE IF NOT EXISTS wallet_events (
    signature TEXT PRIMARY KEY, amount_cents INTEGER NOT NULL, created_at TEXT NOT NULL, notified_at TEXT
  );
  CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS usage_user_idx ON usage_events (user_id, created_at);
`);
