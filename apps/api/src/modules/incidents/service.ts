import { prisma } from "../../db.js";
import { conflict, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { notifyGuardiansText, notifyRetrigger } from "../notify/dispatcher.js";
import { sosAck, sosEnRoute, sosResolved } from "../notify/messages.js";
import { toEventDTO } from "./dto.js";
import { endIncidentShare } from "./incidentShare.js";
import { emitIncidentUpdate } from "./realtime.js";
import { type IncidentAction, type IncidentStatus, isLive, isOpen, OPEN_STATUSES, transition } from "./stateMachine.js";

const EVENT_FOR: Record<Exclude<IncidentAction, "create" | "activate">, string> = {
  cancel: "CANCELLED",
  userSafe: "RESOLVED",
  ack: "ACKNOWLEDGED",
  enroute: "EN_ROUTE",
  resolve: "RESOLVED",
};

export interface ChangeOpts {
  actor: string; // USER | RESPONDER:<name> | SYSTEM
  note?: string | null;
  outcome?: string;
  responder?: { id: string; name: string };
  /** Restrict to this owner (USER routes): anything else is 404. */
  ownerId?: string;
  /** Responder routes: a PENDING incident is invisible to responders (404), checked on the same read. */
  responderVisible?: boolean;
}

/**
 * The only way (besides the grace job) an incident changes status. Uses a compare-and-set
 * update (`WHERE status = <what we read>`) so it can't race the grace job or a second request:
 * if the row changed underneath us we re-read and re-validate.
 */
export async function changeStatus(incidentId: string, action: Exclude<IncidentAction, "create" | "activate">, opts: ChangeOpts) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await prisma.incident.findUnique({ where: { id: incidentId }, include: { user: { select: { name: true } } } });
    if (!current || (opts.ownerId && current.userId !== opts.ownerId)) throw notFound("Incident not found");
    // Never activated (PENDING, or cancelled in grace) = invisible to responders.
    if (opts.responderVisible && (current.status === "PENDING" || !current.activatedAt)) throw notFound("Incident not found");
    const from = current.status as IncidentStatus;
    const to = transition(from, action);
    const now = new Date();
    const data: Record<string, unknown> = { status: to };
    if (!isOpen(to)) data.resolvedAt = now;
    if (action === "userSafe") data.outcome = "SAFE";
    if (action === "resolve" && opts.outcome) data.outcome = opts.outcome;
    if (action === "ack") data.acknowledgedAt = now;
    if (action === "enroute" && !current.acknowledgedAt) data.acknowledgedAt = now;
    if (opts.responder && (action === "ack" || action === "enroute" || action === "resolve")) {
      data.responderId = opts.responder.id;
      data.responderName = opts.responder.name;
    }

    // The CAS update and its IncidentEvent commit together, or not at all (hard rule 4).
    const event = await prisma.$transaction(async (tx) => {
      const { count } = await tx.incident.updateMany({ where: { id: incidentId, status: from }, data });
      if (count === 0) return null; // lost a race (e.g. grace job just activated it): re-read and re-check
      return tx.incidentEvent.create({
        data: {
          incidentId,
          type: EVENT_FOR[action],
          actor: opts.actor,
          note: opts.note ?? (data.outcome ? String(data.outcome) : null),
        },
      });
    });
    if (!event) continue;
    await emitIncidentUpdate({ id: incidentId, userId: current.userId, status: to }, toEventDTO(event), {
      responders: from !== "PENDING", // responders never saw it while PENDING
    });

    if (!isOpen(to)) {
      await endIncidentShare(incidentId).catch((err) => logger.error({ err, incidentId }, "ending incident share failed"));
    }
    const name = current.user.name;
    const text =
      to === "RESOLVED" && isLive(from)
        ? sosResolved(name, String(data.outcome ?? "RESOLVED"))
        : action === "ack"
          ? sosAck(name)
          : action === "enroute"
            ? sosEnRoute(name)
            : null;
    if (text) void notifyGuardiansText(current.userId, text, { incidentId, kind: action }).catch(() => undefined);

    // Built from what we wrote (no re-read): the CAS update succeeded with exactly `data`.
    const { user: _user, ...row } = current;
    return { ...row, ...(data as Partial<typeof row>) };
  }
  throw conflict("The SOS changed while updating, try again", "INVALID_TRANSITION");
}

/**
 * The phone's triggeredAt is only a hint. It is clamped to [now − 15 min, now]: a clock running ahead
 * can't pin it in the future, and a stale or backdated value can't widen the guardian trail, misattribute an old
 * backlog or fire an instant "pressed again". An SOS queued offline for longer is still accepted (as of 15 min ago).
 */
export const TRIGGER_BACKDATE_MAX_MS = 15 * 60_000;
export function clampTriggeredAt(triggered: Date, now: Date): Date {
  const t = triggered.getTime();
  if (!Number.isFinite(t) || t > now.getTime()) return now;
  return new Date(Math.max(t, now.getTime() - TRIGGER_BACKDATE_MAX_MS));
}

export const openIncidentOf = (userId: string) =>
  prisma.incident.findFirst({ where: { userId, status: { in: [...OPEN_STATUSES] } }, orderBy: { createdAt: "desc" } });

const RECENT_CLOSED_MS = 10 * 60 * 1000;

/** The user's open incident, or the most recent one closed in the last 10 minutes. */
export async function currentIncidentOf(userId: string) {
  const open = await openIncidentOf(userId);
  if (open) return open;
  return prisma.incident.findFirst({
    where: { userId, status: { in: ["RESOLVED", "CANCELLED"] }, resolvedAt: { gte: new Date(Date.now() - RECENT_CLOSED_MS) } },
    orderBy: { resolvedAt: "desc" },
  });
}

/**
 * SOS pressed again while an incident that started more than 10 min ago is still live.
 * Writes one RETRIGGERED event (at most one per 10 min, under an advisory lock) and returns it, or null.
 */
export const RETRIGGER_AFTER_MS = 10 * 60 * 1000;
export async function retriggerIfStale(incident: {
  id: string;
  userId: string;
  status: string;
  createdAt: Date;
  activatedAt: Date | null;
}) {
  if (!isLive(incident.status as IncidentStatus)) return null;
  // Measured from server time (activation, else creation), never from the phone's triggeredAt.
  const startedAt = incident.activatedAt ?? incident.createdAt;
  if (Date.now() - startedAt.getTime() < RETRIGGER_AFTER_MS) return null;
  const since = new Date(Date.now() - RETRIGGER_AFTER_MS);
  const [, rows] = await prisma.$transaction([
    prisma.$executeRaw`SELECT pg_advisory_xact_lock(732002)`,
    prisma.$queryRaw<{ id: number; type: string; actor: string; note: string | null; at: Date }[]>`
      INSERT INTO "IncidentEvent" ("incidentId", "type", "actor", "note")
      SELECT ${incident.id}::uuid, 'RETRIGGERED', 'USER', 'SOS pressed again'
      WHERE NOT EXISTS (
        SELECT 1 FROM "IncidentEvent" e
        WHERE e."incidentId" = ${incident.id}::uuid AND e."type" = 'RETRIGGERED' AND e."at" >= ${since}
      )
      RETURNING "id", "type", "actor", "note", "at"`,
  ]);
  const ev = rows[0];
  if (!ev) return null;
  await emitIncidentUpdate({ id: incident.id, userId: incident.userId, status: incident.status as IncidentStatus }, toEventDTO(ev));
  logger.warn({ incidentId: incident.id }, "SOS re-triggered on an old open incident");
  void notifyRetrigger(incident.id).catch((err) => logger.error({ err, incidentId: incident.id }, "retrigger re-alert failed"));
  return ev;
}

/** Responder note: an IncidentEvent NOTE without a status change (allowed on any responder-visible incident). */
export async function addNote(incidentId: string, text: string, actor: string) {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: { id: true, userId: true, status: true, activatedAt: true },
  });
  if (!incident || incident.status === "PENDING" || !incident.activatedAt) throw notFound("Incident not found");
  const event = await prisma.incidentEvent.create({ data: { incidentId, type: "NOTE", actor, note: text } });
  await emitIncidentUpdate({ id: incident.id, userId: incident.userId, status: incident.status as IncidentStatus }, toEventDTO(event));
  return event;
}
