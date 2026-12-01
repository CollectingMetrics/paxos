// Outbox SQL.
// Every insert is one exclusive transaction that commits BEFORE any network call (rule 2: persist first).
import { OUTBOX } from "../config";
import { kvSetIn, type KvKey } from "../db/kv";
import { getDb, type Db } from "../db/sqlite";
import { cancelRowId, planEviction, type OutboxKind, type OutboxRow, type PointMeta } from "./policy";

export interface NewOutboxRow {
  id: string;
  kind: OutboxKind;
  priority: number;
  userId: string;
  mode: OutboxRow["mode"];
  body: string;
  recordedAt: number;
}

export interface OutboxCounts {
  points: number;
  incidents: number;
  cancels: number;
  shareEnds: number;
}

export interface KvWrite {
  key: KvKey;
  value: unknown;
}

/** Everything flush/index need from storage. A fake implements this in tests. */
export interface OutboxRepo {
  /** Insert (dedupe by id), run eviction, and apply optional kv writes, all in one transaction. */
  insert(rows: readonly NewOutboxRow[], kvWrites?: readonly KvWrite[]): Promise<void>;
  /** All non-point rows of the user + the oldest `pointLimit` points not in `excludeIds`. */
  head(userId: string, pointLimit: number, excludeIds?: readonly string[]): Promise<OutboxRow[]>;
  /** attempts+1 on the given ids; returns the ids that still existed (a row deleted meanwhile is not sent). */
  markAttempt(ids: readonly string[]): Promise<string[]>;
  setError(ids: readonly string[], error: string): Promise<void>;
  deleteIds(ids: readonly string[]): Promise<number>;
  /** Atomically delete a row only if it was never handed to the network (attempts = 0). */
  deleteIfUnsent(id: string): Promise<boolean>;
  counts(userId?: string): Promise<OutboxCounts>;
  deleteExpiredPoints(cutoff: number): Promise<number>;
  /** Rows queued while nobody was signed in (user_id '') are adopted by the next signed-in user. */
  adoptOrphans(userId: string): Promise<void>;
  /** Purge rows that belong to anyone but `userId` (login as a different user). */
  deleteOtherUsers(userId: string): Promise<number>;
  /** Logout: drop every row. */
  deleteAll(): Promise<number>;
  /** logout: drop every row except the given kinds (unsent share_end rows survive for a re-login). */
  deleteAllExceptKinds(keep: readonly OutboxKind[]): Promise<number>;
  /**
 * The server folded incident `fromId` into `toId`. Re-point a queued cancel at the real incident
 * (a cancel for the local id would 404 and be treated as "done"). Returns true if a row was rewritten.
 */
  retargetCancel(fromId: string, toId: string): Promise<boolean>;
}

interface DbRow {
  id: string;
  kind: OutboxKind;
  priority: number;
  user_id: string;
  mode: string | null;
  body: string;
  recorded_at: number;
  attempts: number;
  last_error: string | null;
  created_at: number;
}

const toRow = (r: DbRow): OutboxRow => ({
  id: r.id,
  kind: r.kind,
  priority: r.priority,
  userId: r.user_id,
  mode: (r.mode as OutboxRow["mode"]) ?? null,
  body: r.body,
  recordedAt: r.recorded_at,
  attempts: r.attempts,
  lastError: r.last_error,
  createdAt: r.created_at,
});

/** SQLite caps bound parameters (999 on old builds); keep IN lists well below. */
const CHUNK = 200;
const chunks = <T>(xs: readonly T[]) => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
};
const qs = (n: number) => new Array(n).fill("?").join(",");

export function createSqliteRepo(
  provider: () => Promise<Db> = getDb,
  opts: { now?: () => number; maxPoints?: number } = {},
): OutboxRepo {
  const now = opts.now ?? Date.now;
  const maxPoints = opts.maxPoints ?? OUTBOX.maxPoints;
  // The cap COUNT(*) runs once a minute or every ~1 % of the cap in new points, not on every insert.
  // The queue can overshoot the cap by at most that slack before eviction catches up.
  const capSlack = Math.max(1, Math.floor(maxPoints / 100));
  let capCheckedAt = -Infinity;
  let pointsSinceCapCheck = Infinity;

  return {
    async insert(rows, kvWrites = []) {
      if (!rows.length && !kvWrites.length) return;
      const db = await provider();
      await db.withExclusiveTransactionAsync(async (tx) => {
        const t = now();
        for (const r of rows) {
          await tx.runAsync(
            `INSERT OR IGNORE INTO outbox (id, kind, priority, user_id, mode, body, recorded_at, attempts, last_error, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
            r.id,
            r.kind,
            r.priority,
            r.userId,
            r.mode,
            r.body,
            r.recordedAt,
            t,
          );
        }
        for (const w of kvWrites) await kvSetIn(tx, w.key, w.value, t);

        const newPoints = rows.reduce((n, r) => n + (r.kind === "point" ? 1 : 0), 0);
        pointsSinceCapCheck += newPoints;
        if (newPoints && (pointsSinceCapCheck >= capSlack || t - capCheckedAt >= OUTBOX.housekeepingEveryMs)) {
          capCheckedAt = t;
          pointsSinceCapCheck = 0;
          const c = await tx.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'point'");
          if ((c?.n ?? 0) > maxPoints) {
            const meta = await tx.getAllAsync<{ id: string; mode: string | null; recorded_at: number }>(
              "SELECT id, mode, recorded_at FROM outbox WHERE kind = 'point'",
            );
            const evict = planEviction(
              meta.map<PointMeta>((m) => ({ id: m.id, mode: m.mode as PointMeta["mode"], recordedAt: m.recorded_at })),
              t,
              maxPoints,
            );
            for (const part of chunks(evict)) {
              // kind = 'point' guard: eviction can never touch incident/cancel/share_end rows.
              await tx.runAsync(`DELETE FROM outbox WHERE kind = 'point' AND id IN (${qs(part.length)})`, ...part);
            }
          }
        }
      });
    },

    async head(userId, pointLimit, excludeIds = []) {
      const db = await provider();
      const others = await db.getAllAsync<DbRow>(
        "SELECT * FROM outbox WHERE user_id = ? AND kind != 'point' ORDER BY priority, recorded_at, id",
        userId,
      );
      const ex = excludeIds.slice(0, 900);
      const points = await db.getAllAsync<DbRow>(
        `SELECT * FROM outbox WHERE user_id = ? AND kind = 'point'${ex.length ? ` AND id NOT IN (${qs(ex.length)})` : ""}
         ORDER BY recorded_at, id LIMIT ?`,
        userId,
        ...ex,
        pointLimit,
      );
      return [...others, ...points].map(toRow);
    },

    async markAttempt(ids) {
      if (!ids.length) return [];
      const db = await provider();
      if (ids.length === 1) {
        const r = await db.runAsync("UPDATE outbox SET attempts = attempts + 1 WHERE id = ?", ids[0]!);
        return r.changes > 0 ? [ids[0]!] : [];
      }
      const alive: string[] = [];
      for (const part of chunks(ids)) {
        await db.runAsync(`UPDATE outbox SET attempts = attempts + 1 WHERE id IN (${qs(part.length)})`, ...part);
        const rows = await db.getAllAsync<{ id: string }>(
          `SELECT id FROM outbox WHERE id IN (${qs(part.length)})`,
          ...part,
        );
        const present = new Set(rows.map((r) => r.id));
        alive.push(...part.filter((id) => present.has(id)));
      }
      return alive;
    },

    async setError(ids, error) {
      if (!ids.length) return;
      const db = await provider();
      for (const part of chunks(ids)) {
        await db.runAsync(`UPDATE outbox SET last_error = ? WHERE id IN (${qs(part.length)})`, error.slice(0, 200), ...part);
      }
    },

    async deleteIds(ids) {
      if (!ids.length) return 0;
      const db = await provider();
      let n = 0;
      for (const part of chunks(ids)) {
        const r = await db.runAsync(`DELETE FROM outbox WHERE id IN (${qs(part.length)})`, ...part);
        n += r.changes;
      }
      return n;
    },

    async deleteIfUnsent(id) {
      const db = await provider();
      const r = await db.runAsync("DELETE FROM outbox WHERE id = ? AND attempts = 0", id);
      return r.changes > 0;
    },

    async counts(userId) {
      const db = await provider();
      const rows = userId
        ? await db.getAllAsync<{ kind: OutboxKind; n: number }>(
            "SELECT kind, COUNT(*) AS n FROM outbox WHERE user_id = ? GROUP BY kind",
            userId,
          )
        : await db.getAllAsync<{ kind: OutboxKind; n: number }>("SELECT kind, COUNT(*) AS n FROM outbox GROUP BY kind");
      const c: OutboxCounts = { points: 0, incidents: 0, cancels: 0, shareEnds: 0 };
      for (const r of rows) {
        if (r.kind === "point") c.points = r.n;
        else if (r.kind === "incident") c.incidents = r.n;
        else if (r.kind === "cancel") c.cancels = r.n;
        else if (r.kind === "share_end") c.shareEnds = r.n;
      }
      return c;
    },

    async deleteExpiredPoints(cutoff) {
      const db = await provider();
      const r = await db.runAsync("DELETE FROM outbox WHERE priority = 3 AND kind = 'point' AND recorded_at < ?", cutoff);
      return r.changes;
    },

    async adoptOrphans(userId) {
      if (!userId) return;
      const db = await provider();
      await db.runAsync("UPDATE outbox SET user_id = ? WHERE user_id = ''", userId);
    },

    async deleteOtherUsers(userId) {
      const db = await provider();
      const r = await db.runAsync("DELETE FROM outbox WHERE user_id != ?", userId);
      return r.changes;
    },

    async deleteAll() {
      const db = await provider();
      const r = await db.runAsync("DELETE FROM outbox");
      return r.changes;
    },

    async deleteAllExceptKinds(keep) {
      const db = await provider();
      const r = keep.length
        ? await db.runAsync(`DELETE FROM outbox WHERE kind NOT IN (${qs(keep.length)})`, ...keep)
        : await db.runAsync("DELETE FROM outbox");
      return r.changes;
    },

    async retargetCancel(fromId, toId) {
      if (fromId === toId) return false;
      const db = await provider();
      let moved = false;
      await db.withExclusiveTransactionAsync(async (tx) => {
        const exists = await tx.getFirstAsync<{ id: string }>("SELECT id FROM outbox WHERE id = ?", cancelRowId(toId));
        if (exists) {
          // A cancel for the real incident is already queued: the local one is redundant.
          const r = await tx.runAsync("DELETE FROM outbox WHERE id = ?", cancelRowId(fromId));
          moved = r.changes > 0;
          return;
        }
        const r = await tx.runAsync(
          "UPDATE outbox SET id = ?, body = ? WHERE id = ? AND kind = 'cancel'",
          cancelRowId(toId),
          JSON.stringify({ incidentId: toId }),
          cancelRowId(fromId),
        );
        moved = r.changes > 0;
      });
      return moved;
    },
  };
}

export const repo: OutboxRepo = createSqliteRepo();
