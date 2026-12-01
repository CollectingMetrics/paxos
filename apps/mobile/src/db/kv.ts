// Typed key/value store in SQLite.
// Shared by the UI and headless tasks. Values are JSON.
import type { TrackingMode } from "../api/types";
import { log } from "../lib/log";
import type { LocalIncident } from "../store/incident";
import type { Fix, ShareInfo, UploadError } from "../store/tracking";
import { getDb, type Db } from "./sqlite";

export type KvKey =
  | "tracking.mode"
  | "tracking.desired"
  | "tracking.sosSince"
  | "share.current"
  | "incident.current"
  | "fix.last"
  | "upload.lastOkAt"
  | "upload.lastError"
  | "outbox.backoff"
  | "outbox.blocked"
  | "guardians.cache"
  | "session.userId"
  | "health.taskRestarts"
  | "health.lastTaskWakeAt"
  | "perm.oemAck"
  | "onboarding.done";

export interface OutboxBackoff {
  /** consecutive failed flushes */
  attempt: number;
  /** ms epoch before which a non-urgent flush does not send */
  nextAt: number;
}

/**
 * The value shape stored under each key (documentation + `kvTyped` helpers).
 * Keys owned by other lanes are `unknown` here; their owners define the shape.
 */
export interface KvValues {
  "tracking.mode": TrackingMode;
  "tracking.desired": { sharing: boolean };
  /** When the current SOS tracking began (ms epoch); picks the accuracy tier. Cleared when SOS ends. */
  "tracking.sosSince": number;
  "share.current": ShareInfo;
  "incident.current": LocalIncident;
  "fix.last": Fix;
  "upload.lastOkAt": number;
  "upload.lastError": UploadError;
  "outbox.backoff": OutboxBackoff;
  "outbox.blocked": "AUTH";
  "guardians.cache": unknown;
  "session.userId": string;
  "health.taskRestarts": number;
  "health.lastTaskWakeAt": number;
  "perm.oemAck": unknown;
  /** Replaces AsyncStorage "@safetrack/onboarding_done" (AsyncStorage removed). */
  "onboarding.done": boolean;
}

export interface Kv {
  get<T = unknown>(key: KvKey): Promise<T | null>;
  set(key: KvKey, value: unknown): Promise<void>;
  del(key: KvKey): Promise<void>;
  /** Several keys in ONE statement. Missing keys are absent from the result. Optional for fakes. */
  getMany?(keys: readonly KvKey[]): Promise<Partial<Record<KvKey, unknown>>>;
}

/** `kv.getMany` when the implementation has it, else one `get` per key. */
export async function kvGetMany(kv: Kv, keys: readonly KvKey[]): Promise<Partial<Record<KvKey, unknown>>> {
  if (kv.getMany) return kv.getMany(keys);
  const out: Partial<Record<KvKey, unknown>> = {};
  for (const k of keys) {
    const v = await kv.get(k);
    if (v !== null) out[k] = v;
  }
  return out;
}

/** Statements usable inside an exclusive transaction (`tx`) too. */
export async function kvSetIn(db: Pick<Db, "runAsync">, key: KvKey, value: unknown, now = Date.now()) {
  if (value === undefined || value === null) {
    await db.runAsync("DELETE FROM kv WHERE key = ?", key);
    return;
  }
  await db.runAsync(
    "INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    key,
    JSON.stringify(value),
    now,
  );
}

export function createKv(provider: () => Promise<Db>): Kv {
  return {
    async get<T = unknown>(key: KvKey): Promise<T | null> {
      const db = await provider();
      const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM kv WHERE key = ?", key);
      if (!row) return null;
      try {
        return JSON.parse(row.value) as T;
      } catch {
        log.warn("kv: corrupt value dropped", key);
        await db.runAsync("DELETE FROM kv WHERE key = ?", key);
        return null;
      }
    },
    async getMany(keys) {
      const out: Partial<Record<KvKey, unknown>> = {};
      if (!keys.length) return out;
      const db = await provider();
      const rows = await db.getAllAsync<{ key: KvKey; value: string }>(
        `SELECT key, value FROM kv WHERE key IN (${keys.map(() => "?").join(",")})`,
        ...keys,
      );
      for (const r of rows) {
        try {
          out[r.key] = JSON.parse(r.value);
        } catch {
          log.warn("kv: corrupt value dropped", r.key);
          await db.runAsync("DELETE FROM kv WHERE key = ?", r.key);
        }
      }
      return out;
    },
    async set(key, value) {
      await kvSetIn(await provider(), key, value);
    },
    async del(key) {
      const db = await provider();
      await db.runAsync("DELETE FROM kv WHERE key = ?", key);
    },
  };
}

/** The app's kv, backed by safetrack.db. */
export const kv: Kv = createKv(getDb);

/** Same kv with value types inferred from the key (optional sugar over `kv`). */
export const kvTyped = {
  get: <K extends KvKey>(key: K) => kv.get<KvValues[K]>(key),
  set: <K extends KvKey>(key: K, value: KvValues[K] | null) => kv.set(key, value),
  del: (key: KvKey) => kv.del(key),
};
