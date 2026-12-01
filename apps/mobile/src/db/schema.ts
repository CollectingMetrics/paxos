// SQLite schema for safetrack.db.
// Migrations are applied in order by db/sqlite.ts; MIGRATIONS[i] moves PRAGMA user_version from i to i+1.
// Never edit a shipped migration: append a new one.

export const DB_NAME = "safetrack.db";

/** Connection-level pragmas, run on every open (not persisted by SQLite except journal_mode). */
export const PRAGMAS = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
`;

export const MIGRATIONS: readonly string[] = [
  // v1: outbox + kv
  `
CREATE TABLE IF NOT EXISTS outbox (
  id          TEXT PRIMARY KEY NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('incident','cancel','share_end','point')),
  priority    INTEGER NOT NULL,
  user_id     TEXT NOT NULL,
  mode        TEXT,
  body        TEXT NOT NULL,
  recorded_at INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS outbox_order ON outbox(user_id, priority, recorded_at);
CREATE INDEX IF NOT EXISTS outbox_prio_time ON outbox(priority, recorded_at);
CREATE TABLE IF NOT EXISTS kv (
  key        TEXT PRIMARY KEY NOT NULL,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`,
];

export const SCHEMA_VERSION = MIGRATIONS.length;
