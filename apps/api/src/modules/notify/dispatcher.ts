import { prisma } from "../../db.js";
import { logger } from "../../lib/logger.js";
import { toEventDTO, toNotificationDTO } from "../incidents/dto.js";
import { endIncidentShare, incidentShareUrl } from "../incidents/incidentShare.js";
import { emitIncidentUpdate, emitNotificationUpdate } from "../incidents/realtime.js";
import { isLive, LIVE_STATUSES, type IncidentStatus } from "../incidents/stateMachine.js";
import { type AlertFix, sosAlert, sosEscalated, sosResolved, sosRetriggered } from "./messages.js";
import { sendTelegram } from "./telegram.js";

/**
 * Guardian alert delivery. One Notification row per (incident, guardian, TELEGRAM).
 * Guardians who never linked Telegram are skipped (no row): they rely on the phone-side SMS fallback.
 *
 * durable dispatch: `ensureDispatched` is idempotent per guardian (a guardian with a Notification row
 * is never alerted again) and finishes by setting `Incident.dispatchedAt` + one DISPATCHED event in a single
 * transaction. Until then the recovery sweep (jobs.ts) keeps retrying. A short DB lease
 * (`dispatchClaimedAt`) stops two sweeps or two processes from alerting the same guardians twice.
 */
const CHANNEL = "TELEGRAM";
export const DISPATCH_LEASE_MS = 2 * 60_000;
export const MAX_ATTEMPTS = 4;

async function alertText(incidentId: string, shareUrl: string | null, now = new Date()) {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId }, include: { user: true } });
  if (!incident) return null;
  const u = incident.user;
  // The user's last position carries its real fix time; the incident start fix is only a fallback
  // (it has no time when an old client didn't send `fixAt`).
  const fix: AlertFix | null =
    u.lastLat != null && u.lastLng != null
      ? { lat: u.lastLat, lng: u.lastLng, accuracy: u.lastAccuracy, at: u.lastAt }
      : incident.startLat != null && incident.startLng != null
        ? { lat: incident.startLat, lng: incident.startLng, accuracy: null, at: null }
        : null;
  const text = sosAlert(u.name, shareUrl, fix, u.lastBattery, u.phone, now);
  return { incident, text };
}

/** Send to one guardian and record the outcome. Notification row + NOTIFIED/NOTIFY_FAILED event are one tx. */
async function deliver(
  incident: { id: string; userId: string; status: IncidentStatus },
  guardian: { id: string; name: string; telegramChatId: string },
  text: string,
  isRetry: boolean,
) {
  const result = await sendTelegram(guardian.telegramChatId, text, { guardianId: guardian.id });
  const status = result.ok ? "SENT" : "FAILED";
  const lastError = result.ok ? null : result.error.slice(0, 300);
  const now = new Date();
  const [row, event] = await prisma.$transaction(async (tx) => {
    const n = await tx.notification.upsert({
      where: { incidentId_guardianId_channel: { incidentId: incident.id, guardianId: guardian.id, channel: CHANNEL } },
      create: { incidentId: incident.id, guardianId: guardian.id, guardianName: guardian.name, channel: CHANNEL, status, lastError, sentAt: now },
      update: { status, lastError, sentAt: now, guardianName: guardian.name, attempts: isRetry ? { increment: 1 } : undefined },
      include: { guardian: { select: { name: true } } },
    });
    const ev = await tx.incidentEvent.create({
      data: {
        incidentId: incident.id,
        type: result.ok ? "NOTIFIED" : "NOTIFY_FAILED",
        actor: "SYSTEM",
        note: result.ok ? `Telegram → ${guardian.name}` : `Telegram → ${guardian.name}: ${lastError}`,
      },
    });
    return [n, ev] as const;
  });
  const dto = toNotificationDTO(row);
  emitNotificationUpdate(incident.id, incident.userId, dto);
  await emitIncidentUpdate(incident, toEventDTO(event));
  return dto;
}

export type DispatchResult = "dispatched" | "busy" | "not-live";

/**
 * Alert every linked guardian once, then mark the incident dispatched. Safe to call any number of
 * times from anywhere (activation, recovery sweep, boot). Throws only if the dispatch could not finish;
 * the lease is then released so the next sweep retries.
 */
export async function ensureDispatched(incidentId: string): Promise<DispatchResult> {
  const now = new Date();
  const { count } = await prisma.incident.updateMany({
    where: {
      id: incidentId,
      dispatchedAt: null,
      status: { in: [...LIVE_STATUSES] },
      OR: [{ dispatchClaimedAt: null }, { dispatchClaimedAt: { lt: new Date(now.getTime() - DISPATCH_LEASE_MS) } }],
    },
    data: { dispatchClaimedAt: now },
  });
  if (count === 0) {
    const i = await prisma.incident.findUnique({ where: { id: incidentId }, select: { status: true, dispatchedAt: true } });
    return i && isLive(i.status as IncidentStatus) && !i.dispatchedAt ? "busy" : "not-live";
  }

  let finished = false;
  try {
    const owner = await prisma.incident.findUniqueOrThrow({ where: { id: incidentId }, select: { userId: true } });
    const url = await incidentShareUrl(incidentId, owner.userId);
    const built = await alertText(incidentId, url);
    if (!built) return "not-live";
    // A cancel / "I'm safe" may have landed while we created the share: end it and stop.
    if (!isLive(built.incident.status as IncidentStatus)) {
      await endIncidentShare(incidentId);
      return "not-live";
    }
    const incident = { id: built.incident.id, userId: built.incident.userId, status: built.incident.status as IncidentStatus };
    const [guardians, existing] = await Promise.all([
      prisma.guardian.findMany({ where: { userId: incident.userId, telegramChatId: { not: null } }, orderBy: { createdAt: "asc" } }),
      prisma.notification.findMany({ where: { incidentId, channel: CHANNEL }, select: { guardianId: true } }),
    ]);
    const done = new Set(existing.map((n) => n.guardianId));
    const pending = guardians.filter((g) => !done.has(g.id));
    const results = await Promise.all(
      pending
        .map((g) =>
          deliver(incident, { id: g.id, name: g.name, telegramChatId: g.telegramChatId! }, built.text, false).catch((err) => {
            logger.error({ err, incidentId, guardianId: g.id }, "dispatch to guardian failed");
            return null;
          }),
        ),
    );
    // The status was checked before sending, and sending takes time. If the user said "I'm safe" (or a
    // responder resolved it) in between, the guardians just alerted got the "resolved" text before the alert:
    // tell them again so the SOS is never the last thing they read.
    const alerted = pending.filter((_g, i) => results[i]?.status === "SENT");
    await followUpIfClosed(incidentId, alerted.map((g) => g.telegramChatId!));

    // A delivery whose outcome couldn't be recorded is retried by the sweep (the guardian still has no row).
    if (results.some((r) => r === null)) throw new Error("some deliveries were not recorded");

    const rows = await prisma.notification.findMany({ where: { incidentId, channel: CHANNEL }, select: { status: true } });
    const sent = rows.filter((r) => r.status === "SENT").length;
    const events = await prisma.$transaction(async (tx) => {
      const marked = await tx.incident.updateMany({
        where: { id: incidentId, dispatchedAt: null },
        data: { dispatchedAt: new Date(), dispatchClaimedAt: null },
      });
      if (marked.count === 0) return [];
      const evs = [
        await tx.incidentEvent.create({
          data: { incidentId, type: "DISPATCHED", actor: "SYSTEM", note: `${sent} sent, ${rows.length - sent} failed` },
        }),
      ];
      if (guardians.length === 0) {
        evs.push(
          await tx.incidentEvent.create({
            data: { incidentId, type: "NO_GUARDIAN_REACHABLE", actor: "SYSTEM", note: "No guardian has connected Telegram" },
          }),
        );
      }
      return evs;
    });
    finished = true;
    for (const ev of events) await emitIncidentUpdate(incident, toEventDTO(ev));
    if (events.length) logger.info({ incidentId, sent, total: rows.length }, "SOS dispatched");
    return "dispatched";
  } finally {
    if (!finished) {
      await prisma.incident
        .updateMany({ where: { id: incidentId, dispatchedAt: null }, data: { dispatchClaimedAt: null } })
        .catch((err) => logger.error({ err, incidentId }, "releasing dispatch lease failed"));
    }
  }
}

/**
 * NO_GUARDIAN_REACHABLE after retries: live, dispatched incidents where nothing was ever SENT and no
 * delivery can be retried any more. Written once per incident.
 */
export async function flagUnreachable() {
  const incidents = await prisma.incident.findMany({
    where: {
      status: { in: [...LIVE_STATUSES] },
      dispatchedAt: { not: null },
      notifications: {
        some: {},
        none: { OR: [{ status: "SENT" }, { attempts: { lt: MAX_ATTEMPTS }, guardian: { telegramChatId: { not: null } } }] },
      },
      events: { none: { type: "NO_GUARDIAN_REACHABLE" } },
    },
    select: { id: true, userId: true, status: true },
  });
  for (const i of incidents) {
    const ev = await prisma.incidentEvent.create({
      data: { incidentId: i.id, type: "NO_GUARDIAN_REACHABLE", actor: "SYSTEM", note: "Every guardian alert failed after all retries" },
    });
    logger.warn({ incidentId: i.id }, "no guardian reachable");
    await emitIncidentUpdate({ ...i, status: i.status as IncidentStatus }, toEventDTO(ev));
  }
  return incidents.length;
}

/** Re-send one FAILED notification (retry job, or a responder's manual resend). */
export async function resendNotification(notificationId: string) {
  const n = await prisma.notification.findUnique({ where: { id: notificationId }, include: { guardian: true, incident: true } });
  if (!n || !n.guardian?.telegramChatId) return null; // Guardian deleted → nothing to resend
  if (!isLive(n.incident.status as IncidentStatus)) return null; // never re-alert for a closed SOS
  const url = await incidentShareUrl(n.incidentId, n.incident.userId);
  const built = await alertText(n.incidentId, url);
  if (!built) return null;
  const dto = await deliver(
    { id: built.incident.id, userId: built.incident.userId, status: built.incident.status as IncidentStatus },
    { id: n.guardian.id, name: n.guardian.name, telegramChatId: n.guardian.telegramChatId },
    built.text,
    true,
  );
  if (dto.status === "SENT") await followUpIfClosed(n.incidentId, [n.guardian.telegramChatId]);
  return dto;
}

/**
 * Best-effort status update to every linked guardian (ack / en route / resolved / escalation / retrigger).
 * No Notification rows are written (those track the SOS alert itself); the outcome is logged.
 */
export async function notifyGuardiansText(userId: string, text: string, ctx: { incidentId?: string; kind?: string } = {}) {
  const guardians = await prisma.guardian.findMany({ where: { userId, telegramChatId: { not: null } } });
  if (guardians.length === 0) return { sent: 0, failed: 0, sentTo: [] as string[] };
  const results = await Promise.all(
    guardians.map((g) =>
      sendTelegram(g.telegramChatId!, text, { guardianId: g.id }).catch((err: Error) => ({ ok: false as const, error: err.message })),
    ),
  );
  const sentTo = guardians.filter((_g, i) => results[i]!.ok).map((g) => g.telegramChatId!);
  const sent = sentTo.length;
  const failed = results.length - sent;
  logger.info({ ...ctx, sent, failed }, "guardian status update");
  return { sent, failed, sentTo };
}

async function realert(incidentId: string, wrap: (alert: string) => string, kind: string) {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId }, select: { userId: true, status: true } });
  if (!incident || !isLive(incident.status as IncidentStatus)) return;
  const url = await incidentShareUrl(incidentId, incident.userId);
  const built = await alertText(incidentId, url);
  if (!built) return;
  const chats = await notifyGuardiansText(incident.userId, wrap(built.text), { incidentId, kind });
  await followUpIfClosed(incidentId, chats.sentTo);
}

/**
 * Sent after any SOS alert went out: if the incident closed while the alert was being sent, the guardians who
 * just got it are told it is over. Without this, "she is safe" could arrive before the alert and the alert
 * would be the last word. Best effort; never throws.
 */
export async function followUpIfClosed(incidentId: string, chatIds: string[]) {
  if (chatIds.length === 0) return 0;
  try {
    const i = await prisma.incident.findUnique({ where: { id: incidentId }, select: { status: true, outcome: true, user: { select: { name: true } } } });
    if (!i || isLive(i.status as IncidentStatus) || i.status === "PENDING") return 0;
    const text = sosResolved(i.user.name, i.outcome ?? i.status);
    await Promise.all(chatIds.map((c) => sendTelegram(c, text, {}).catch(() => undefined)));
    logger.info({ incidentId, count: chatIds.length }, "closing message re-sent after a late alert");
    return chatIds.length;
  } catch (err) {
    logger.error({ err, incidentId }, "follow-up after alert failed");
    return 0;
  }
}

/**
 * Recovery after a restart: a dispatch that was cut off mid-way leaves `dispatchClaimedAt` set. If the incident
 * has closed since, its guardians may have received an alert after the closing message: send the closing
 * message once more to every linked guardian and clear the claim. Runs from the recovery sweep.
 */
export async function closeInterruptedDispatches(now = new Date()) {
  const stale = await prisma.incident.findMany({
    where: {
      status: "RESOLVED",
      dispatchedAt: null,
      dispatchClaimedAt: { not: null, lt: new Date(now.getTime() - DISPATCH_LEASE_MS) },
    },
    select: { id: true, userId: true },
    take: 50,
  });
  for (const i of stale) {
    // Clear first: a second sweep or process must not send it again.
    const { count } = await prisma.incident.updateMany({ where: { id: i.id, dispatchClaimedAt: { not: null } }, data: { dispatchClaimedAt: null } });
    if (count === 0) continue;
    const guardians = await prisma.guardian.findMany({ where: { userId: i.userId, telegramChatId: { not: null } }, select: { telegramChatId: true } });
    await followUpIfClosed(i.id, guardians.map((g) => g.telegramChatId!));
  }
  return stale.length;
}

/** Escalation (no ack for 2 min): re-send the full alert once to every linked guardian, best effort. */
export const notifyEscalation = (incidentId: string) => realert(incidentId, sosEscalated, "escalation");

/** SOS pressed again on an old open incident: re-send the full alert. */
export const notifyRetrigger = (incidentId: string) => realert(incidentId, sosRetriggered, "retrigger");
