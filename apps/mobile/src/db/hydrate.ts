// kv → zustand hydration.
// Lives in src/db (not in the stores) because stores must not import db.
// Called by bootstrap at cold start and by bootstrap/appState on every return to foreground.
import type { TrackingMode } from "../api/types";
import { log } from "../lib/log";
import { useIncident, type LocalIncident } from "../store/incident";
import { useTracking, type Fix, type ShareInfo, type UploadError } from "../store/tracking";
import { kv as defaultKv, type Kv } from "./kv";
import { getDb, type Db } from "./sqlite";

export async function hydrateTrackingFromKv(kv: Kv = defaultKv, provider: () => Promise<Db> = getDb): Promise<void> {
  const [mode, share, lastFix, okAt, lastErr, blocked] = await Promise.all([
    kv.get<TrackingMode>("tracking.mode"),
    kv.get<ShareInfo>("share.current"),
    kv.get<Fix>("fix.last"),
    kv.get<number>("upload.lastOkAt"),
    kv.get<UploadError>("upload.lastError"),
    kv.get<string>("outbox.blocked"),
  ]);
  const db = await provider();
  const c = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM outbox");
  useTracking.getState().patch({
    mode: mode ?? "OFF",
    share,
    lastFix,
    lastUploadOkAt: okAt,
    lastUploadError: lastErr,
    uploadBlocked: blocked === "AUTH" ? "AUTH" : null,
    outboxCount: c?.n ?? 0,
  });
}

export async function hydrateIncidentFromKv(kv: Kv = defaultKv): Promise<void> {
  const current = await kv.get<LocalIncident>("incident.current");
  useIncident.getState().setCurrent(current);
}

/** Re-read everything the background task may have changed. Never throws. */
export async function hydrateFromKv(kv: Kv = defaultKv, provider: () => Promise<Db> = getDb): Promise<void> {
  const results = await Promise.allSettled([hydrateTrackingFromKv(kv, provider), hydrateIncidentFromKv(kv)]);
  for (const r of results) if (r.status === "rejected") log.warn("hydrateFromKv failed", r.reason);
}
