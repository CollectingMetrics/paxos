import { type IncidentEventDTO, type IncidentUpdateEvent, type NotificationDTO, PUBLIC_EVENT_TYPES } from "../../contracts.js";
import { prisma } from "../../db.js";
import { emitTo, leaveRoom } from "../../realtime/socket.js";
import { activeShareWhere } from "../tracking/service.js";
import type { IncidentStatus } from "./stateMachine.js";

/**
 * Room fan-out for incident events.
 * `responders` is left out while an incident is still PENDING (or was cancelled from PENDING):
 * responders only ever see incidents once the grace window has passed.
 * The guardian live page (share:<id>) only gets the public allowlist, with names and notes stripped.
 */
const PUBLIC_TYPES = new Set<string>(PUBLIC_EVENT_TYPES);

/** Public-safe view of an event, or null if the guardian page must not see it. */
export function publicEvent(e: IncidentEventDTO): IncidentEventDTO | null {
  if (!PUBLIC_TYPES.has(e.type)) return null;
  const actor = e.actor.startsWith("RESPONDER") ? "RESPONDER" : e.actor;
  // Only fixed SYSTEM texts are safe; user/responder notes (free text, outcomes with notes) are dropped.
  return { ...e, actor, note: e.actor === "SYSTEM" ? e.note : null };
}

export async function emitIncidentUpdate(
  incident: { id: string; userId: string; status: IncidentStatus },
  event: IncidentEventDTO,
  opts: { responders?: boolean } = {},
) {
  const rooms = [`incident:${incident.id}`, `user:${incident.userId}`];
  if (opts.responders !== false) rooms.push("responders");
  // `lastEvent` lets clients patch their list without refetching; `event` stays for older clients.
  const payload: IncidentUpdateEvent = { id: incident.id, status: incident.status, event, lastEvent: event };
  emitTo(rooms, "incident:update", payload);

  const pub = publicEvent(event);
  if (!pub) return;
  const shareRooms: string[] = [];
  const shareId = await incidentShareId(incident.id);
  if (shareId) shareRooms.push(`share:${shareId}`);
  // A guardian already watching a personal share sees the SOS live too (GET /public/track shows the
  // user's live SOS on it). Same rule as responders: nothing from the grace window (PENDING / cancelled in grace).
  if (opts.responders !== false) {
    const personal = await prisma.shareSession.findMany({ where: { ...activeShareWhere(incident.userId), incidentId: null }, select: { id: true } });
    for (const s of personal) shareRooms.push(`share:${s.id}`);
  }
  if (shareRooms.length) {
    const publicPayload: IncidentUpdateEvent = { id: incident.id, status: incident.status, event: pub, lastEvent: pub };
    emitTo(shareRooms, "incident:update", publicPayload);
  }
}

/**
 * Incident → share id, cached in memory. Only hits are cached: the share row is created at activation
 * (upsert on incidentId keeps the same id when re-keyed), so a cached id never goes stale while the incident lives.
 */
const shareIdCache = new Map<string, string>();
async function incidentShareId(incidentId: string): Promise<string | null> {
  const hit = shareIdCache.get(incidentId);
  if (hit) return hit;
  const share = await prisma.shareSession.findUnique({ where: { incidentId }, select: { id: true } });
  if (!share) return null;
  if (shareIdCache.size > 5000) shareIdCache.clear();
  shareIdCache.set(incidentId, share.id);
  return share.id;
}
export const forgetIncidentShare = (incidentId: string) => shareIdCache.delete(incidentId);

/** `{ incidentId, notification: NotificationDTO }`. Never sent to the public guardian page. */
export function emitNotificationUpdate(incidentId: string, ownerId: string, notification: NotificationDTO) {
  emitTo([`incident:${incidentId}`, `user:${ownerId}`, "responders"], "notification:update", {
    incidentId,
    notification,
  });
}

/** Tell the guardian page, then remove its sockets from the room so nothing else reaches them. */
export function emitShareEnded(shareId: string) {
  emitTo([`share:${shareId}`], "share:ended", { id: shareId });
  leaveRoom(`share:${shareId}`);
}
