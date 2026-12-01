// Offline outbox public API.
// Persist first, send second: every enqueue commits to SQLite before returning, and only
// `flush` talks to the network. Safe to call from the UI and from headless background tasks.
import { cancelIncident, createIncident } from "../api/incidents";
import { postLocations } from "../api/locations";
import { endShare } from "../api/shares";
import type { IncidentIn, LocationPointIn, TrackingMode } from "../api/types";
import { getUserId } from "../auth/session";
import { kv, type KvKey } from "../db/kv";
import { log } from "../lib/log";
import { useTracking } from "../store/tracking";
import { createFlusher, type FlushOptions, type FlushResult, type OutboxEvent } from "./flush";
import { cancelRowId, PRIORITY, shareEndRowId } from "./policy";
import { repo, type KvWrite, type NewOutboxRow, type OutboxCounts } from "./repo";
import { createTriggers } from "./triggers";

export type { FlushResult, FlushOptions, OutboxEvent } from "./flush";
export type { OutboxCounts, KvWrite } from "./repo";

// ---- events -------------------------------------------------------------------------------------------
const listeners = new Set<(e: OutboxEvent) => void>();

/** Subscribe to acks/rejections (sos engine adopts server incident ids, share clears share.current…). */
export function onOutboxEvent(listener: (e: OutboxEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---- user scoping ---------------------------------------------------------------------------------------
/** Signed-in user, else the last known one (so SOS rows queued after a 401 still carry an owner), else ''. */
async function ownerId(): Promise<string> {
  try {
    const id = (await getUserId()) ?? (await kv.get<string>("session.userId"));
    if (!id) flusher.noteOrphans(); // Housekeeping is throttled; make sure this row gets adopted
    return id ?? "";
  } catch (e) {
    log.warn("outbox: owner lookup failed", e);
    flusher.noteOrphans();
    return "";
  }
}

const flusher = createFlusher({
  repo,
  kv,
  transport: { postLocations, createIncident, cancelIncident, endShare },
  getUserId,
  onEvent: (e) => listeners.forEach((l) => l(e)),
});

// ---- store sync (best effort, never throws) ------------------------------------------------------------
async function syncCount(): Promise<void> {
  try {
    const c = await repo.counts();
    useTracking.getState().setOutboxCount(c.points + c.incidents + c.cancels + c.shareEnds);
  } catch {
    /* store sync is cosmetic */
  }
}

function syncAfterFlush(r: FlushResult): void {
  const s = useTracking.getState();
  if (r.remaining >= 0) s.setOutboxCount(r.remaining);
  if (r.blocked) s.setUploadBlocked(r.blocked);
  if (r.sent > 0) s.setLastUploadOkAt(Date.now());
  if (r.error && r.error !== "BACKOFF" && r.error !== "NO_SESSION") {
    s.setLastUploadError({ at: Date.now(), message: r.error });
  } else if (r.sent > 0 && !r.error) {
    s.setLastUploadError(null);
  }
}

// ---- CONTRACTS API ---------------------------------------------------------------------------------------
/** Queue location fixes. `mode` is the tracking mode they were recorded in (eviction keeps SOS points longest). */
export async function enqueuePoints(
  points: LocationPointIn[],
  mode: TrackingMode,
  opts: { userId?: string; syncCount?: boolean } = {},
): Promise<void> {
  if (!points.length) return;
  // The location task already knows the user and flushes (which syncs the count) right after.
  const userId = opts.userId ?? (await ownerId());
  const rows: NewOutboxRow[] = points.map((p) => {
    const at = Date.parse(p.recordedAt);
    return {
      id: p.id,
      kind: "point",
      priority: PRIORITY.point,
      userId,
      mode,
      body: JSON.stringify(p),
      recordedAt: Number.isFinite(at) ? at : Date.now(),
    };
  });
  await repo.insert(rows);
  if (opts.syncCount !== false) void syncCount();
}

/**
 * Queue an SOS. `opts.kv` writes are committed in the SAME transaction as the row
 *.
 */
export async function enqueueIncident(body: IncidentIn, opts: { kv?: readonly KvWrite[] } = {}): Promise<void> {
  const userId = await ownerId();
  await repo.insert(
    [
      {
        id: body.id,
        kind: "incident",
        priority: PRIORITY.incident,
        userId,
        mode: null,
        body: JSON.stringify(body),
        recordedAt: Date.now(),
      },
    ],
    opts.kv,
  );
  void syncCount();
}

/** Queue a cancel / "I'm safe". It is sent only after the incident row itself has been acked. */
export async function enqueueCancel(incidentId: string, opts: { kv?: readonly KvWrite[] } = {}): Promise<void> {
  const userId = await ownerId();
  await repo.insert(
    [
      {
        id: cancelRowId(incidentId),
        kind: "cancel",
        priority: PRIORITY.cancel,
        userId,
        mode: null,
        body: JSON.stringify({ incidentId }),
        recordedAt: Date.now(),
      },
    ],
    opts.kv,
  );
  void syncCount();
}

export async function enqueueShareEnd(shareId: string, opts: { kv?: readonly KvWrite[] } = {}): Promise<void> {
  const userId = await ownerId();
  await repo.insert(
    [
      {
        id: shareEndRowId(shareId),
        kind: "share_end",
        priority: PRIORITY.share_end,
        userId,
        mode: null,
        body: JSON.stringify({ shareId }),
        recordedAt: Date.now(),
      },
    ],
    opts.kv,
  );
  void syncCount();
}

/** Drain the queue. Single-flight: concurrent callers share one run. Never throws. */
export async function flush(opts?: FlushOptions): Promise<FlushResult> {
  const r = await flusher.flush(opts);
  syncAfterFlush(r);
  return r;
}

/** Queue sizes across all users (Health screen, triggers). */
export function count(): Promise<OutboxCounts> {
  return repo.counts();
}

// ---- extras (not in CONTRACTS; additive) ----------------------------------------------------------------
/**
 * SOS local cancel: delete the incident row only if it was never handed to the network.
 * Atomic with flush (flush bumps `attempts` before sending and skips rows that vanished). true = nothing left the phone.
 */
export function dropIfUnsent(rowId: string): Promise<boolean> {
  return repo.deleteIfUnsent(rowId).then((ok) => {
    void syncCount();
    return ok;
  });
}

/** Point a queued cancel for `fromId` at the incident the server folded it into. Never throws. */
export async function retargetCancel(fromId: string, toId: string): Promise<boolean> {
  try {
    return await repo.retargetCancel(fromId, toId);
  } catch (e) {
    log.warn("outbox: retarget failed", e);
    return false;
  }
}

const USER_SCOPED_OUTBOX_KEYS: KvKey[] = ["outbox.backoff", "outbox.blocked", "upload.lastOkAt", "upload.lastError"];

/**
 * Call after every successful sign-in. Same user as before → unblock + reset backoff (backlog flushes).
 * Different user → purge the previous user's rows (incl. ones queued while signed out). Records kv session.userId.
 */
export async function resetForUser(userId: string): Promise<void> {
  const prev = await kv.get<string>("session.userId");
  if (prev && prev !== userId) {
    const n = await repo.deleteOtherUsers(userId);
    if (n) log.info("outbox: purged rows of previous user", n);
    for (const k of USER_SCOPED_OUTBOX_KEYS) await kv.del(k);
  } else {
    await repo.adoptOrphans(userId);
    await kv.del("outbox.blocked");
    await kv.del("outbox.backoff");
  }
  await kv.set("session.userId", userId);
  useTracking.getState().setUploadBlocked(null);
  void syncCount();
}

/**
 * logout (no open SOS): drop the account's location points, SOS and cancel rows, but keep unsent share_end
 * rows. They hold only a share id and carry the user's id, so they are sent if the same user signs in again
 * (another user's sign-in purges them in resetForUser). The guardian link also closes on its own at expiry.
 */
export async function purgeForLogout(): Promise<number> {
  const n = await repo.deleteAllExceptKinds(["share_end"]);
  for (const k of USER_SCOPED_OUTBOX_KEYS) await kv.del(k);
  void syncCount();
  return n;
}

/** Forget the backoff window (NetInfo came back, user tapped "Retry now"). */
export function resetBackoff(): Promise<void> {
  return kv.del("outbox.backoff");
}

// ---- triggers ---------------------------------------------------------------------------------------------
const triggers = createTriggers({ flush, count, resetBackoff });

/** AppState active → flush · NetInfo offline→online → reset backoff + flush · 15 s interval while foreground and queue > 0. */
export const startTriggers = triggers.start;
