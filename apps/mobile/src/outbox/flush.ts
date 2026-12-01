// Outbox drain loop.
// Transport, storage and clock are injected so this file is unit-tested with fakes (outbox/index.ts wires the real ones).
import type {
  IncidentDTO,
  IncidentIn,
  IncidentStatus,
  LocationPointIn,
  TrackingMode,
} from "../api/types";
import { OUTBOX } from "../config";
import { kvGetMany, type Kv, type OutboxBackoff } from "../db/kv";
import { log } from "../lib/log";
import {
  BISECT_STATUSES,
  bisect,
  isSosUrgent,
  nextBatch,
  outboxBackoffDelay,
  pointTtlCutoff,
  type OutboxRow,
} from "./policy";
import type { OutboxCounts, OutboxRepo } from "./repo";

export type FlushResult = {
  sent: number;
  remaining: number;
  mode?: TrackingMode;
  incidentStatus?: IncidentStatus | null;
  blocked?: "AUTH";
  error?: string;
};

export interface FlushOptions {
  /** SOS: ignore the backoff window (the SOS engine drives the retry schedule). */
  urgent?: boolean;
  /** Stop starting new requests after this long (UI 30 s, background task 10 s). */
  budgetMs?: number;
  /** The tracking mode the caller already knows (saves a kv read when picking the backoff cap). */
  mode?: TrackingMode;
}

/** The api calls the outbox drives. None of them auto-retry. */
export interface OutboxTransport {
  postLocations(
    points: LocationPointIn[],
  ): Promise<{ accepted: string[]; mode: TrackingMode; incidentStatus: IncidentStatus | null }>;
  createIncident(body: IncidentIn): Promise<IncidentDTO>;
  cancelIncident(id: string): Promise<{ status: IncidentStatus }>;
  endShare(id: string): Promise<void>;
}

/** Things engines (sos, tracking, share) may want to react to. Listeners must not throw (errors are swallowed). */
export type OutboxEvent =
  | { type: "incident:acked"; localId: string; incident: IncidentDTO }
  | { type: "incident:rejected"; localId: string; status?: number; code?: string }
  | { type: "cancel:acked"; incidentId: string; status: IncidentStatus | null }
  | { type: "share_end:acked"; shareId: string }
  | { type: "points:acked"; accepted: string[]; mode: TrackingMode; incidentStatus: IncidentStatus | null }
  | { type: "blocked"; reason: "AUTH" };

export interface FlushDeps {
  repo: OutboxRepo;
  kv: Kv;
  transport: OutboxTransport;
  getUserId: () => Promise<string | null>;
  now?: () => number;
  rand?: () => number;
  onEvent?: (e: OutboxEvent) => void;
}

/** Structural view of api/errors ApiError so fakes can be plain objects. */
export interface ApiErrorLike {
  kind?: "network" | "timeout" | "http" | "parse";
  status?: number;
  code?: string;
  retriable?: boolean;
  retryAfterMs?: number;
  message?: string;
}

type Failure =
  | { type: "auth"; label: string }
  | { type: "retry"; label: string; retryAfterMs?: number }
  | { type: "reject"; label: string; status: number; code?: string };

export function classifyError(e: unknown): Failure {
  const a = (e && typeof e === "object" ? e : {}) as ApiErrorLike;
  const status = typeof a.status === "number" ? a.status : undefined;
  const label = a.kind ? (status ? `${a.kind}:${status}${a.code ? `:${a.code}` : ""}` : a.kind) : "unknown";
  if (a.kind === "http" && status === 401) return { type: "auth", label };
  if (a.kind === "http" && status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return { type: "reject", label, status, code: a.code };
  }
  // network, timeout, 5xx, 408, 429, parse, or a non-ApiError throw: transient, keep rows and back off.
  return { type: "retry", label, retryAfterMs: a.retryAfterMs };
}

const total = (c: OutboxCounts) => c.points + c.incidents + c.cancels + c.shareEnds;

type StopFailure = Exclude<Failure, { type: "reject" }>;
type Step = { ok: true; sent: number } | { ok: false; failure: StopFailure; ids: string[] };

export interface Flusher {
  flush(opts?: FlushOptions): Promise<FlushResult>;
  /** A row was queued with no owner (user_id ''): adopt orphans on the next run, whatever the throttle says. */
  noteOrphans(): void;
}

export function createFlusher(deps: FlushDeps): Flusher {
  const { repo, kv, transport } = deps;
  const now = deps.now ?? Date.now;
  const rand = deps.rand ?? Math.random;
  const emit = (e: OutboxEvent) => {
    try {
      deps.onEvent?.(e);
    } catch (err) {
      log.warn("outbox listener threw", err);
    }
  };

  let housekeptAt = -Infinity;
  let housekeptFor: string | null = null;
  let orphansPending = false;

  async function run(opts: FlushOptions): Promise<FlushResult> {
    const urgent = !!opts.urgent;
    const deadline = now() + (opts.budgetMs ?? OUTBOX.timeBudgetUiMs);

    const userId = await deps.getUserId();
    if (!userId) return { sent: 0, remaining: total(await repo.counts()), error: "NO_SESSION" };

    // One statement for the three state keys (was three), and their presence tells us which
    // `kv.del`s at the end are no-ops.
    const state = await kvGetMany(kv, ["outbox.blocked", "outbox.backoff", "upload.lastError"]);
    if (state["outbox.blocked"] === "AUTH") {
      return { sent: 0, remaining: total(await repo.counts(userId)), blocked: "AUTH" };
    }
    const prevBackoff = (state["outbox.backoff"] as OutboxBackoff | undefined) ?? null;
    if (!urgent && prevBackoff && prevBackoff.nextAt > now()) {
      return { sent: 0, remaining: total(await repo.counts(userId)), error: "BACKOFF" };
    }

    // Orphan adoption + TTL sweep at most once a minute (or for a different user), not on every wake.
    if (orphansPending || housekeptFor !== userId || now() - housekeptAt >= OUTBOX.housekeepingEveryMs) {
      orphansPending = false;
      await repo.adoptOrphans(userId);
      const expired = await repo.deleteExpiredPoints(pointTtlCutoff(now()));
      if (expired) log.info("outbox: expired points dropped", expired);
      housekeptAt = now();
      housekeptFor = userId;
    }

    const skip = new Set<string>();
    let sent = 0;
    let succeeded = false;
    let failure: StopFailure | undefined;
    let mode: TrackingMode | undefined;
    let incidentStatus: IncidentStatus | null | undefined;
    let lastRows: OutboxRow[] = [];

    const rejectSingle = async (row: OutboxRow, f: Extract<Failure, { type: "reject" }>) => {
      skip.add(row.id);
      await repo.setError([row.id], f.label);
      log.warn(`outbox: ${row.kind} rejected, kept`, row.id, f.label);
    };

    async function sendPoints(rows: OutboxRow[]): Promise<Step> {
      const alive = new Set(await repo.markAttempt(rows.map((r) => r.id)));
      const live: OutboxRow[] = [];
      const bodies: LocationPointIn[] = [];
      for (const r of rows) {
        if (!alive.has(r.id)) continue;
        try {
          bodies.push(JSON.parse(r.body) as LocationPointIn);
          live.push(r);
        } catch {
          await repo.deleteIds([r.id]);
          log.warn("outbox: unparseable point dropped", r.id);
        }
      }
      if (!live.length) return { ok: true, sent: 0 };
      try {
        const res = await transport.postLocations(bodies);
        const acc = new Set(res.accepted);
        const accepted = live.filter((r) => acc.has(r.id)).map((r) => r.id);
        const notAccepted = live.filter((r) => !acc.has(r.id)).map((r) => r.id);
        await repo.deleteIds(accepted);
        if (notAccepted.length) {
          notAccepted.forEach((id) => skip.add(id));
          await repo.setError(notAccepted, "not_accepted");
        }
        mode = res.mode;
        incidentStatus = res.incidentStatus;
        emit({ type: "points:acked", accepted, mode: res.mode, incidentStatus: res.incidentStatus });
        return { ok: true, sent: accepted.length };
      } catch (e) {
        const f = classifyError(e);
        if (f.type === "reject" && BISECT_STATUSES.includes(f.status)) {
          if (live.length === 1) {
            await repo.deleteIds([live[0]!.id]);
            log.warn("outbox: poison point dropped", live[0]!.id, f.label);
            return { ok: true, sent: 0 };
          }
          let n = 0;
          for (const half of bisect(live)) {
            const step = await sendPoints(half);
            if (!step.ok) return step;
            n += step.sent;
          }
          return { ok: true, sent: n };
        }
        // Other 4xx on points (403/404…) are not a malformed row: never delete, back off.
        const asRetry: StopFailure = f.type === "reject" ? { type: "retry", label: f.label } : f;
        return { ok: false, failure: asRetry, ids: live.map((r) => r.id) };
      }
    }

    /** `call` may return a callback that runs after the row is deleted (events fire once the queue is consistent). */
    async function sendSingle(
      row: OutboxRow,
      call: () => Promise<(() => void) | void>,
      doneStatuses: number[],
    ): Promise<Step> {
      const alive = await repo.markAttempt([row.id]);
      if (!alive.length) return { ok: true, sent: 0 }; // deleted meanwhile (e.g. local cancel)
      try {
        const after = await call();
        await repo.deleteIds([row.id]);
        after?.();
        return { ok: true, sent: 1 };
      } catch (e) {
        const f = classifyError(e);
        if (f.type === "reject") {
          if (doneStatuses.includes(f.status)) {
            await repo.deleteIds([row.id]);
            return { ok: true, sent: 1 };
          }
          await rejectSingle(row, f);
          if (row.kind === "incident") emit({ type: "incident:rejected", localId: row.id, status: f.status, code: f.code });
          return { ok: true, sent: 0 };
        }
        return { ok: false, failure: f, ids: [row.id] };
      }
    }

    while (now() < deadline) {
      lastRows = await repo.head(userId, OUTBOX.pointsPerBatch, [...skip]);
      const batch = nextBatch(lastRows, skip);
      if (!batch) break;

      let step: Step;
      switch (batch.kind) {
        case "incident": {
          const row = batch.row;
          let body: IncidentIn;
          try {
            body = JSON.parse(row.body) as IncidentIn;
          } catch {
            // Never silently drop an SOS: keep it, surface it, move on.
            skip.add(row.id);
            await repo.setError([row.id], "corrupt_body");
            log.error("outbox: corrupt incident row kept", row.id);
            continue;
          }
          step = await sendSingle(
            row,
            async () => {
              const dto = await transport.createIncident(body);
              incidentStatus = dto.status;
              // Folded into another open incident → a cancel queued for the local id must follow it,
              // before the cancel row becomes eligible (it is withheld only while this incident row exists).
              if (dto.id && dto.id !== row.id) {
                try {
                  await repo.retargetCancel(row.id, dto.id);
                } catch (e) {
                  log.warn("outbox: cancel retarget failed", e);
                }
              }
              return () => emit({ type: "incident:acked", localId: row.id, incident: dto });
            },
            [],
          );
          break;
        }
        case "cancel": {
          const { incidentId } = batch;
          let acked = false;
          step = await sendSingle(
            batch.row,
            async () => {
              const r = await transport.cancelIncident(incidentId);
              incidentStatus = r.status;
              acked = true;
              return () => emit({ type: "cancel:acked", incidentId, status: r.status });
            },
            [404, 409], // already terminal / unknown → nothing left to cancel (engine refetches state)
          );
          if (step.ok && step.sent && !acked) emit({ type: "cancel:acked", incidentId, status: null });
          break;
        }
        case "share_end": {
          const { shareId } = batch;
          step = await sendSingle(
            batch.row,
            async () => {
              await transport.endShare(shareId);
            },
            [403, 404, 409, 410], // share already gone
          );
          if (step.ok && step.sent) emit({ type: "share_end:acked", shareId });
          break;
        }
        case "points":
          step = await sendPoints(batch.rows);
          break;
      }

      if (step.ok) {
        sent += step.sent;
        if (step.sent > 0) succeeded = true;
        continue;
      }
      failure = step.failure;
      await repo.setError(step.ids, failure.label);
      break;
    }

    const t = now();
    const result: FlushResult = { sent, remaining: 0 };
    if (mode !== undefined) result.mode = mode;
    if (incidentStatus !== undefined) result.incidentStatus = incidentStatus;

    if (succeeded) await kv.set("upload.lastOkAt", t);

    if (failure?.type === "auth") {
      await kv.set("outbox.blocked", "AUTH");
      await kv.set("upload.lastError", { at: t, message: failure.label });
      emit({ type: "blocked", reason: "AUTH" });
      log.warn("outbox: blocked by 401");
      result.blocked = "AUTH";
      result.error = failure.label;
    } else if (failure) {
      const prev = succeeded ? null : prevBackoff;
      const attempt = prev?.attempt ?? 0;
      const sosMode = opts.mode ?? (await kv.get<TrackingMode>("tracking.mode"));
      const delay = outboxBackoffDelay(attempt, isSosUrgent(lastRows, sosMode), failure.retryAfterMs, rand);
      await kv.set("outbox.backoff", { attempt: attempt + 1, nextAt: t + delay } satisfies OutboxBackoff);
      await kv.set("upload.lastError", { at: t, message: failure.label });
      log.info("outbox: flush failed, backoff", failure.label, delay);
      result.error = failure.label;
    } else {
      if (prevBackoff) await kv.del("outbox.backoff");
      if (succeeded && state["upload.lastError"] !== undefined) await kv.del("upload.lastError");
    }

    result.remaining = total(await repo.counts(userId));
    return result;
  }

  // Single-flight (concurrency): callers during a run share its result. An urgent caller arriving
  // during a non-urgent run (which may have bailed on backoff) waits for it, then runs urgently itself.
  let running: { p: Promise<FlushResult>; urgent: boolean } | null = null;

  function flush(opts: FlushOptions = {}): Promise<FlushResult> {
    const urgent = !!opts.urgent;
    if (running) {
      if (running.urgent || !urgent) return running.p;
      return running.p.catch(() => undefined).then(() => flush(opts));
    }
    const p: Promise<FlushResult> = run(opts)
      .catch((e: unknown): FlushResult => {
        log.error("outbox: flush crashed", e);
        return { sent: 0, remaining: -1, error: "crash" };
      })
      .finally(() => {
        if (running?.p === p) running = null;
      });
    running = { p, urgent };
    return p;
  }

  return {
    flush,
    noteOrphans: () => {
      orphansPending = true;
    },
  };
}
