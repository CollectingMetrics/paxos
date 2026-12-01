// Singleton SQLite connection.
// Usable from the UI and from headless background tasks: no React, no stores.
import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import { log } from "../lib/log";
import { DB_NAME, MIGRATIONS, PRAGMAS } from "./schema";
import { serializeDb } from "./serial";

/**
 * The subset of expo-sqlite's async API this app uses. Typed structurally so tests can back it
 * with node:sqlite (see db/testing/nodeSqlite.ts).
 */
export type Db = Pick<
  SQLiteDatabase,
  "execAsync" | "runAsync" | "getFirstAsync" | "getAllAsync" | "withExclusiveTransactionAsync"
>;

let dbPromise: Promise<Db> | null = null;

/**
 * Opens safetrack.db once per JS runtime, enables WAL and runs pending migrations. the returned handle
 * serialises every statement and transaction on this one connection (db/serial.ts), so the UI, the location task
 * and the SOS engine never collide with "database is locked".
 */
export function getDb(): Promise<Db> {
  if (!dbPromise) {
    dbPromise = open().catch((e: unknown) => {
      dbPromise = null; // allow a retry on the next call
      log.error("db open failed", e);
      throw e;
    });
  }
  return dbPromise;
}

async function open(): Promise<Db> {
  const raw: SQLiteDatabase = await openDatabaseAsync(DB_NAME);
  const db = serializeDb(raw);
  await db.execAsync(PRAGMAS);
  await migrate(db);
  return db;
}

/** Applies MIGRATIONS above the current PRAGMA user_version, each in its own exclusive transaction. */
export async function migrate(db: Db): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  let version = row?.user_version ?? 0;
  while (version < MIGRATIONS.length) {
    const sql = MIGRATIONS[version]!;
    const next = version + 1;
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync(sql);
      await tx.execAsync(`PRAGMA user_version = ${next}`);
    });
    log.info("db migrated to", next);
    version = next;
  }
  return version;
}

/** Tests only: forget the singleton so the next getDb reopens. */
export function __resetDbForTests(): void {
  dbPromise = null;
}
