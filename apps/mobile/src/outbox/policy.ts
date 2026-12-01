// Pure outbox policy. No I/O, no clocks: everything is passed in.
import type { TrackingMode } from "../api/types";
import { OUTBOX, SOS } from "../config";
import { backoffDelay, scheduleDelay } from "../lib/backoff";

export type OutboxKind = "incident" | "cancel" | "share_end" | "point";

export const PRIORITY: Record<OutboxKind, number> = { incident: 0, cancel: 1, share_end: 2, point: 3 };

/** A row of the outbox table, camel-cased. */
export interface OutboxRow {
  id: string;
  kind: OutboxKind;
  priority: number;
  userId: string;
  /** SHARING | SOS for points (eviction); null for other kinds. */
  mode: TrackingMode | null;
  /** JSON request body */
  body: string;
  /** ms epoch: fix time for points, creation time otherwise */
  recordedAt: number;
  attempts: number;
  lastError: string | null;
  createdAt: number;
}

/** Row ids for non-point kinds. Incident rows use the incident id itself. */
export const cancelRowId = (incidentId: string) => `cancel:${incidentId}`;
export const shareEndRowId = (shareId: string) => `share_end:${shareId}`;

export type Batch =
  | { kind: "incident"; row: OutboxRow }
  | { kind: "cancel"; row: OutboxRow; incidentId: string }
  | { kind: "share_end"; row: OutboxRow; shareId: string }
  | { kind: "points"; rows: OutboxRow[] };

const byOrder = (a: OutboxRow, b: OutboxRow) =>
  a.priority - b.priority || a.recordedAt - b.recordedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function cancelIncidentId(row: OutboxRow): string {
  try {
    const b = JSON.parse(row.body) as { incidentId?: string };
    if (b.incidentId) return b.incidentId;
  } catch {
    /* fall through */
  }
  return row.id.startsWith("cancel:") ? row.id.slice("cancel:".length) : row.id;
}

export function shareEndShareId(row: OutboxRow): string {
  try {
    const b = JSON.parse(row.body) as { shareId?: string };
    if (b.shareId) return b.shareId;
  } catch {
    /* fall through */
  }
  return row.id.startsWith("share_end:") ? row.id.slice("share_end:".length) : row.id;
}

/**
 * Picks the next request to send.
 * Order: incidents → cancels (only once their incident row is gone) → share_ends → points oldest-first (≤ limit).
 * `skip`: row ids that already failed non-retriably in this flush (kept in the table, not retried this run).
 * `rows` must contain every pending non-point row of the user (incidents especially) for the cancel rule to hold.
 */
export function nextBatch(
  rows: readonly OutboxRow[],
  skip: ReadonlySet<string> = new Set(),
  limit: number = OUTBOX.pointsPerBatch,
): Batch | null {
  const sorted = [...rows].sort(byOrder);
  const incidentIds = new Set(sorted.filter((r) => r.kind === "incident").map((r) => r.id));

  for (const row of sorted) {
    if (skip.has(row.id)) continue;
    if (row.kind === "incident") return { kind: "incident", row };
    if (row.kind === "cancel") {
      const incidentId = cancelIncidentId(row);
      if (incidentIds.has(incidentId)) continue; // withheld until the incident is acked
      return { kind: "cancel", row, incidentId };
    }
    if (row.kind === "share_end") return { kind: "share_end", row, shareId: shareEndShareId(row) };
  }
  const points = sorted.filter((r) => r.kind === "point" && !skip.has(r.id)).slice(0, Math.max(1, limit));
  return points.length ? { kind: "points", rows: points } : null;
}

/** SOS urgency: any incident/cancel row queued, or mode SOS → short backoff cap. */
export function isSosUrgent(
  rowsOrCounts: readonly Pick<OutboxRow, "kind">[] | { incidents: number; cancels: number },
  mode: TrackingMode | null | undefined,
): boolean {
  if (mode === "SOS") return true;
  if (Array.isArray(rowsOrCounts)) return rowsOrCounts.some((r) => r.kind === "incident" || r.kind === "cancel");
  const c = rowsOrCounts as { incidents: number; cancels: number };
  return c.incidents > 0 || c.cancels > 0;
}

/** Retry-After values beyond this are clamped (a broken header must not park SOS uploads for hours). */
export const MAX_RETRY_AFTER_MS = 5 * 60_000;

/**
 * Delay before the next non-urgent flush after `attempt` consecutive failures (0-based).
 * min(cap, 1000·2^attempt)·(0.8..1.2); cap 60 s normally, 10 s when SOS-urgent. Retry-After overrides.
 */
export function outboxBackoffDelay(
  attempt: number,
  sosUrgent: boolean,
  retryAfterMs?: number | null,
  rand: () => number = Math.random,
): number {
  if (retryAfterMs != null && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
  }
  return backoffDelay(
    attempt,
    {
      baseMs: OUTBOX.backoffBaseMs,
      capMs: sosUrgent ? OUTBOX.backoffCapSosMs : OUTBOX.backoffCapMs,
      jitter: OUTBOX.backoffJitter,
    },
    rand,
  );
}

/** SOS urgent-retry schedule for the SOS engine timer: +0,1,2,3,5,8,13 s then every 10 s, ±10 %. */
export const sosRetryDelay = (attempt: number, rand: () => number = Math.random) =>
  scheduleDelay(attempt, SOS.retryScheduleMs, SOS.retryEveryMsAfterSchedule, SOS.retryJitter, rand);

export interface PointMeta {
  id: string;
  mode: TrackingMode | null;
  recordedAt: number;
}

export const SOS_THIN_AFTER_MS = 10 * 60_000;

/**
 * Which point ids to evict so that at most `max` points remain.
 * 1) oldest non-SOS (SHARING) points first; 2) thin SOS points older than 10 min, keeping every 2nd.
 * Only points are ever passed in: incident/cancel/share_end rows are never evicted.
 * May return fewer ids than the excess (recent SOS points are never evicted); the next insert thins again.
 */
export function planEviction(
  points: readonly PointMeta[],
  now: number,
  max: number = OUTBOX.maxPoints,
): string[] {
  let excess = points.length - max;
  if (excess <= 0) return [];
  const oldestFirst = [...points].sort((a, b) => a.recordedAt - b.recordedAt);
  const out: string[] = [];

  for (const p of oldestFirst) {
    if (excess <= 0) break;
    if (p.mode !== "SOS") {
      out.push(p.id);
      excess--;
    }
  }
  if (excess > 0) {
    const oldSos = oldestFirst.filter((p) => p.mode === "SOS" && p.recordedAt < now - SOS_THIN_AFTER_MS);
    for (let i = 1; i < oldSos.length && excess > 0; i += 2) {
      out.push(oldSos[i]!.id);
      excess--;
    }
  }
  return out;
}

/** Points recorded before this are dropped (48 h TTL). */
export const pointTtlCutoff = (now: number) => now - OUTBOX.pointTtlMs;

/** Split a rejected batch in two halves for bisection (400 on a point batch). */
export function bisect<T>(items: readonly T[]): [T[], T[]] {
  const mid = Math.ceil(items.length / 2);
  return [items.slice(0, mid), items.slice(mid)];
}

/** Statuses on a point batch that mean "some row in here is malformed" → bisect, then drop poison. */
export const BISECT_STATUSES: readonly number[] = [400, 413, 422];
