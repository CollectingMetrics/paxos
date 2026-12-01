// TEST-ONLY: the subset of expo-sqlite's async API (db/sqlite.ts `Db`) backed by Node's built-in node:sqlite,
// so repo/kv/migrations run real SQL in jest. Never import from app code.
import type { Db } from "../sqlite";

interface NodeStatement {
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}
interface NodeDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeStatement;
  close(): void;
}

const flat = (params: unknown[]): unknown[] =>
  params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;

export interface TestDb extends Db {
  close(): void;
  /** Number of exclusive transactions opened (assertions). */
  transactions: number;
}

type NodeSqliteCtor = new (path: string, opts?: { timeout?: number }) => NodeDatabase;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeSqlite = () => (require("node:sqlite") as { DatabaseSync: NodeSqliteCtor }).DatabaseSync;

function statements(db: NodeDatabase) {
  return {
    async execAsync(sql: string) {
      db.exec(sql);
    },
    async runAsync(sql: string, ...params: unknown[]) {
      const r = db.prepare(sql).run(...flat(params));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    async getFirstAsync(sql: string, ...params: unknown[]) {
      return db.prepare(sql).get(...flat(params)) ?? null;
    },
    async getAllAsync(sql: string, ...params: unknown[]) {
      return db.prepare(sql).all(...flat(params));
    },
  };
}

/**
 * repro: a FILE database that behaves like expo-sqlite on Android: `withExclusiveTransactionAsync` runs on a
 * second connection (BEGIN EXCLUSIVE), and neither connection waits for a lock (busy timeout 0), so a write on the
 * main connection while the transaction is open fails with "database is locked".
 */
export function openExpoLikeTestDb(path: string): TestDb {
  const DatabaseSync = nodeSqlite();
  const main = new DatabaseSync(path, { timeout: 0 });
  main.exec("PRAGMA journal_mode = WAL");
  const api = {
    transactions: 0,
    ...statements(main),
    async withExclusiveTransactionAsync(task: (tx: unknown) => Promise<void>) {
      api.transactions += 1;
      const second = new DatabaseSync(path, { timeout: 0 });
      second.exec("BEGIN EXCLUSIVE");
      try {
        await task(statements(second));
        second.exec("COMMIT");
      } catch (e) {
        second.exec("ROLLBACK");
        throw e;
      } finally {
        second.close();
      }
    },
    close() {
      main.close();
    },
  };
  return api as unknown as TestDb;
}

export function openTestDb(): TestDb {
  const DatabaseSync = nodeSqlite();
  const db = new DatabaseSync(":memory:");

  const api = {
    transactions: 0,
    async execAsync(sql: string) {
      db.exec(sql);
    },
    async runAsync(sql: string, ...params: unknown[]) {
      const r = db.prepare(sql).run(...flat(params));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    async getFirstAsync(sql: string, ...params: unknown[]) {
      return db.prepare(sql).get(...flat(params)) ?? null;
    },
    async getAllAsync(sql: string, ...params: unknown[]) {
      return db.prepare(sql).all(...flat(params));
    },
    async withExclusiveTransactionAsync(task: (tx: unknown) => Promise<void>) {
      api.transactions += 1;
      db.exec("BEGIN EXCLUSIVE");
      try {
        await task(api);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    close() {
      db.close();
    },
  };
  return api as unknown as TestDb;
}
