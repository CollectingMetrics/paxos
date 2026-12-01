import { Prisma, prisma } from "../../db.js";
import { logger } from "../../lib/logger.js";
import { emitTo } from "../../realtime/socket.js";
import {
  closeInterruptedDispatches,
  DISPATCH_LEASE_MS,
  ensureDispatched,
  flagUnreachable,
  MAX_ATTEMPTS,
  notifyEscalation,
  resendNotification,
} from "../notify/dispatcher.js";
import { toEventDTO, toIncidentDTO } from "./dto.js";
import { emitIncidentUpdate } from "./realtime.js";
import { isLive, LIVE_STATUSES, type IncidentStatus } from "./stateMachine.js";

/**
 * Server-side fail-safe: the SOS activates when the grace window passes even if the phone dies.
 *
 * - each new incident gets its own timer at `graceUntil` (activation lag ≈ ms, not up to 1 s).
 * A 5 s sweep is the fail-safe (restart, missed timer, second process).
 * - Activation is ONE statement: `UPDATE … → ACTIVE` and its ACTIVATED event are written together.
 * - guardian dispatch runs off the job loop (tracked promise), so N simultaneous SOS don't queue
 * behind each other's Telegram round-trips.
 * - every sweep also recovers live incidents with `dispatchedAt IS NULL` whose dispatch lease is free,
 * so an incident can never stay ACTIVE with zero alerts after a DB blip or a crash.
 */
const SWEEP_EVERY_MS = 5000;
const RETRY_EVERY_MS = 10_000;
const BACKOFF_MS = [10_000, 30_000, 60_000]; // wait after attempt 1, 2, 3
const ESCALATE_EVERY_MS = 5000;
export const ESCALATE_AFTER_SECONDS = 120;

let sweepTimer: NodeJS.Timeout | null = null;
let retryTimer: NodeJS.Timeout | null = null;
let escalateTimer: NodeJS.Timeout | null = null;
let sweepRunning = false;
let escalateRunning = false;
let retryRunning = false;
let accepting = false;
let legacyChecked = false;
let retentionTimer: NodeJS.Timeout | null = null;
let retentionKickoff: NodeJS.Timeout | null = null;
/** When the 5 s sweep last completed (null = jobs not started in this process). */
let lastGraceTickAt: number | null = null;
const activationTimers = new Map<string, NodeJS.Timeout>();
const inflight = new Set<Promise<unknown>>();

/** Run a follow-up off the loop, but remember it so shutdown (and tests) can await it. Never rejects. */
function track<T>(label: string, p: Promise<T>): Promise<T | undefined> {
  const safe = p.catch((err: unknown) => {
    logger.error({ err }, `${label} failed`);
    return undefined;
  });
  inflight.add(safe);
  void safe.finally(() => inflight.delete(safe));
  return safe;
}

/** Await every in-flight activation/dispatch follow-up (graceful shutdown, tests). */
export async function drainIncidentJobs(timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (inflight.size > 0 && Date.now() < deadline) {
    await Promise.race([
      Promise.allSettled([...inflight]),
      new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now()))),
    ]);
  }
}

/** Activate due PENDING incidents (optionally just one) atomically with their ACTIVATED event. */
async function activateDue(onlyId?: string) {
  const now = new Date();
  const only = onlyId ? Prisma.sql`AND "id" = ${onlyId}::uuid` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ id: number; incidentId: string }[]>`
    WITH act AS (
      UPDATE "Incident" SET "status" = 'ACTIVE'::"IncidentStatus", "activatedAt" = ${now}
      WHERE "status" = 'PENDING'::"IncidentStatus" AND "graceUntil" <= ${now} ${only}
      RETURNING "id"
    )
    INSERT INTO "IncidentEvent" ("incidentId", "type", "actor", "note", "at")
    SELECT "id", 'ACTIVATED', 'SYSTEM', 'Grace period ended', ${now} FROM act
    RETURNING "id", "incidentId"`;
  for (const row of rows) {
    const t = activationTimers.get(row.incidentId);
    if (t) clearTimeout(t);
    activationTimers.delete(row.incidentId);
    void track("activation follow-up", onActivated(row.incidentId, row.id));
  }
  return rows.map((r) => r.incidentId);
}

async function onActivated(incidentId: string, eventId: number) {
  const [incident, event] = await Promise.all([
    prisma.incident.findUnique({ where: { id: incidentId }, include: { user: { select: { name: true } } } }),
    prisma.incidentEvent.findUnique({ where: { id: eventId } }),
  ]);
  if (!incident || !event) return;
  const status = incident.status as IncidentStatus;
  if (isLive(status)) {
    emitTo(["responders"], "incident:new", { ...toIncidentDTO(incident), userName: incident.user.name });
    logger.info({ incidentId }, "SOS activated");
  }
  await emitIncidentUpdate({ id: incident.id, userId: incident.userId, status }, toEventDTO(event));
  if (isLive(status)) await ensureDispatched(incidentId);
}

/** Activate exactly at graceUntil. No-op unless the jobs are running (tests drive the sweep directly). */
export function scheduleActivation(incidentId: string, graceUntil: Date) {
  if (!accepting || activationTimers.has(incidentId)) return;
  const delay = Math.max(0, graceUntil.getTime() - Date.now());
  const t = setTimeout(() => {
    activationTimers.delete(incidentId);
    void track("scheduled activation", activateDue(incidentId));
  }, delay);
  t.unref?.();
  activationTimers.set(incidentId, t);
}

/** Live incidents not yet dispatched whose lease is free. Awaits the dispatches it starts. */
export async function runRecoverySweep() {
  const leaseFree = new Date(Date.now() - DISPATCH_LEASE_MS);
  const pending = await prisma.incident.findMany({
    where: {
      status: { in: [...LIVE_STATUSES] },
      dispatchedAt: null,
      OR: [{ dispatchClaimedAt: null }, { dispatchClaimedAt: { lt: leaseFree } }],
    },
    select: { id: true },
    orderBy: { activatedAt: "asc" },
    take: 50,
  });
  if (pending.length) logger.warn({ count: pending.length }, "recovering undispatched SOS");
  await Promise.all(pending.map((p) => track("dispatch recovery", ensureDispatched(p.id))));
  await closeInterruptedDispatches().catch((err) => logger.error({ err }, "closing interrupted dispatches failed"));
  return pending.map((p) => p.id);
}

/** Legacy rows from before the atomic activation: ACTIVE without an ACTIVATED event. Once per boot. */
async function repairLegacyActivations() {
  const orphans = await prisma.incident.findMany({
    where: { status: "ACTIVE", events: { none: { type: "ACTIVATED" } } },
    select: { id: true },
  });
  for (const o of orphans) {
    await prisma.incidentEvent.create({ data: { incidentId: o.id, type: "ACTIVATED", actor: "SYSTEM", note: "Recovered after restart" } });
  }
}

/** The 5 s fail-safe sweep: activate anything due, then recover undispatched live incidents. */
export async function runGraceJob() {
  if (sweepRunning) return;
  sweepRunning = true;
  try {
    if (!legacyChecked) {
      await repairLegacyActivations();
      legacyChecked = true;
    }
    await activateDue();
    lastGraceTickAt = Date.now();
    // Dispatches started by activation hold a lease; the sweep only picks up what has none.
    void track("recovery sweep", runRecoverySweep());
  } catch (err) {
    logger.error({ err }, "grace job failed");
  } finally {
    sweepRunning = false;
  }
}

export async function runRetryJob() {
  if (retryRunning) return;
  retryRunning = true;
  try {
    const failed = await prisma.notification.findMany({
      where: {
        status: "FAILED",
        attempts: { lt: MAX_ATTEMPTS },
        incident: { status: { in: [...LIVE_STATUSES] } },
        guardian: { telegramChatId: { not: null } },
      },
      select: { id: true, attempts: true, sentAt: true },
    });
    const now = Date.now();
    await Promise.all(
      failed
        .filter((n) => now - n.sentAt.getTime() >= (BACKOFF_MS[n.attempts - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!))
        .map((n) => resendNotification(n.id).catch((err) => logger.error({ err, notificationId: n.id }, "retry failed"))),
    );
    await flagUnreachable();
  } catch (err) {
    logger.error({ err }, "retry job failed");
  } finally {
    retryRunning = false;
  }
}

/**
 * Escalation (P6): an ACTIVE incident nobody acknowledged within 120 s gets one ESCALATED event,
 * one re-alert to guardians and an incident:update. "Once" is enforced in SQL: the INSERT only picks
 * incidents without an ESCALATED event, under a transaction-level advisory lock so two processes
 * (dev server + a second instance) can't both insert. Status stays ACTIVE.
 */
export async function runEscalationJob() {
  if (escalateRunning) return;
  escalateRunning = true;
  try {
    const [, rows] = await prisma.$transaction([
      prisma.$executeRaw`SELECT pg_advisory_xact_lock(732001)`,
      prisma.$queryRaw<{ id: number; incidentId: string }[]>`
        INSERT INTO "IncidentEvent" ("incidentId", "type", "actor", "note")
        SELECT i."id", 'ESCALATED', 'SYSTEM', 'No responder acknowledged within 2 minutes'
        FROM "Incident" i
        WHERE i."status" = 'ACTIVE'::"IncidentStatus"
          AND i."activatedAt" <= now() - make_interval(secs => ${ESCALATE_AFTER_SECONDS})
          AND NOT EXISTS (SELECT 1 FROM "IncidentEvent" e WHERE e."incidentId" = i."id" AND e."type" = 'ESCALATED')
        RETURNING "id", "incidentId"`,
    ]);
    for (const row of rows) void track("escalation follow-up", onEscalated(row.id, row.incidentId));
  } catch (err) {
    logger.error({ err }, "escalation job failed");
  } finally {
    escalateRunning = false;
  }
}

async function onEscalated(eventId: number, incidentId: string) {
  const [incident, event] = await Promise.all([
    prisma.incident.findUnique({ where: { id: incidentId }, select: { id: true, userId: true, status: true } }),
    prisma.incidentEvent.findUnique({ where: { id: eventId } }),
  ]);
  if (!incident || !event) return;
  logger.warn({ incidentId }, "SOS escalated: unacknowledged for 2 min");
  await emitIncidentUpdate({ ...incident, status: incident.status as IncidentStatus }, toEventDTO(event));
  await notifyEscalation(incidentId);
}

/** Liveness of the grace loop for /api/health. Stale (> 10 s) = the SOS pipeline is wedged. */
export const GRACE_TICK_MAX_AGE_MS = 10_000;
export function jobsHealth(now = Date.now()) {
  if (!accepting) return { running: false, graceTickAgeMs: null, ok: true };
  // Just started: the first sweep hasn't finished yet; give it one max-age window.
  const age = lastGraceTickAt === null ? null : now - lastGraceTickAt;
  const ok = age === null ? now - startedAt < GRACE_TICK_MAX_AGE_MS : age <= GRACE_TICK_MAX_AGE_MS;
  return { running: true, graceTickAgeMs: age, ok };
}
let startedAt = 0;

/**
 * retention (nightly): location points not tied to an incident are deleted after 30 days; points of a
 * closed incident 90 days after it closed. Incidents themselves (and their audit events) are kept.
 */
export const RETENTION_DAYS = 30;
export const INCIDENT_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
export async function runRetentionPurge(now = new Date()) {
  const plain = new Date(now.getTime() - RETENTION_DAYS * DAY_MS);
  const closed = new Date(now.getTime() - INCIDENT_RETENTION_DAYS * DAY_MS);
  // Points whose incident no longer exists count as non-incident points.
  const general = await prisma.$executeRaw`
    DELETE FROM "LocationPoint" p
    WHERE p."recordedAt" < ${plain}
      AND (p."incidentId" IS NULL OR NOT EXISTS (SELECT 1 FROM "Incident" i WHERE i."id" = p."incidentId"))`;
  const incident = await prisma.$executeRaw`
    DELETE FROM "LocationPoint" p USING "Incident" i
    WHERE p."incidentId" = i."id"
      AND i."status" IN ('RESOLVED'::"IncidentStatus", 'CANCELLED'::"IncidentStatus")
      AND i."resolvedAt" < ${closed}`;
  // Personal shares that ended or expired long ago carry nothing useful either.
  const shares = await prisma.shareSession.deleteMany({ where: { incidentId: null, expiresAt: { lt: plain } } });
  if (general + incident + shares.count > 0) logger.info({ general, incident, shares: shares.count }, "retention purge");
  return { general, incident, shares: shares.count };
}

export function startIncidentJobs() {
  if (sweepTimer) return;
  accepting = true;
  startedAt = Date.now();
  void runGraceJob(); // at boot: catch up incidents whose grace ended (or whose dispatch broke) while we were down
  // Re-arm exact timers for incidents still inside their grace window.
  void track(
    "re-arm activation timers",
    prisma.incident
      .findMany({ where: { status: "PENDING" }, select: { id: true, graceUntil: true } })
      .then((rows) => rows.forEach((r) => scheduleActivation(r.id, r.graceUntil))),
  );
  sweepTimer = setInterval(() => void runGraceJob(), SWEEP_EVERY_MS);
  retryTimer = setInterval(() => void runRetryJob(), RETRY_EVERY_MS);
  escalateTimer = setInterval(() => void runEscalationJob(), ESCALATE_EVERY_MS);
  // First purge a minute after boot (Render free sleeps, so "nightly" can't rely on uptime), then daily.
  const purge = () => void track("retention purge", runRetentionPurge());
  retentionKickoff = setTimeout(purge, 60_000);
  retentionKickoff.unref?.();
  retentionTimer = setInterval(purge, DAY_MS);
  retentionTimer.unref?.();
  logger.info("incident jobs started (grace timers + 5 s sweep, retry 10 s, escalation 5 s)");
}

export function stopIncidentJobs() {
  accepting = false;
  if (sweepTimer) clearInterval(sweepTimer);
  if (retryTimer) clearInterval(retryTimer);
  if (escalateTimer) clearInterval(escalateTimer);
  if (retentionTimer) clearInterval(retentionTimer);
  if (retentionKickoff) clearTimeout(retentionKickoff);
  sweepTimer = retryTimer = escalateTimer = retentionTimer = retentionKickoff = null;
  lastGraceTickAt = null;
  for (const t of activationTimers.values()) clearTimeout(t);
  activationTimers.clear();
}
