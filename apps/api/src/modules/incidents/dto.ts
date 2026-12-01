import { prisma } from "../../db.js";
import type { IncidentStatus } from "./stateMachine.js";

import type { IncidentDetailDTO, IncidentDTO, IncidentEventDTO, IncidentEventType, NotificationDTO } from "../../contracts.js";

/** Canonical wire shapes live in src/contracts.ts; re-exported here for existing imports. */
export type * from "../../contracts.js";

type IncidentRow = {
  id: string;
  status: IncidentStatus;
  trigger: string;
  triggeredAt: Date;
  graceUntil: Date;
  activatedAt: Date | null;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  dispatchedAt?: Date | null;
  responderName: string | null;
  outcome: string | null;
};
type EventRow = { id: number; type: string; actor: string; note: string | null; at: Date };
type NotificationRow = {
  id: string;
  guardianId: string | null;
  guardianName: string;
  channel: string;
  status: "SENT" | "FAILED";
  attempts: number;
  sentAt: Date;
  lastError: string | null;
  guardian: { name: string } | null;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toIncidentDTO = (i: IncidentRow): IncidentDTO => ({
  id: i.id,
  status: i.status,
  trigger: i.trigger,
  triggeredAt: i.triggeredAt.toISOString(),
  graceUntil: i.graceUntil.toISOString(),
  activatedAt: iso(i.activatedAt),
  acknowledgedAt: iso(i.acknowledgedAt),
  resolvedAt: iso(i.resolvedAt),
  dispatchedAt: iso(i.dispatchedAt ?? null),
  responderName: i.responderName,
  outcome: i.outcome,
});

export const toEventDTO = (e: EventRow): IncidentEventDTO => ({
  id: e.id,
  type: e.type as IncidentEventType,
  actor: e.actor,
  note: e.note,
  at: e.at.toISOString(),
});

export const toNotificationDTO = (n: NotificationRow): NotificationDTO => ({
  id: n.id,
  // A deleted guardian leaves guardianId null; the DTO keeps its string type ("" = deleted).
  guardianId: n.guardianId ?? "",
  guardianName: n.guardian?.name ?? (n.guardianName || "Removed guardian"),
  channel: "TELEGRAM",
  status: n.status,
  attempts: n.attempts,
  sentAt: n.sentAt.toISOString(),
  lastError: n.lastError,
});

export async function loadIncidentDetail(id: string): Promise<IncidentDetailDTO | null> {
  const incident = await prisma.incident.findUnique({
    where: { id },
    include: {
      events: { orderBy: [{ at: "asc" }, { id: "asc" }] },
      notifications: { include: { guardian: { select: { name: true } } }, orderBy: { sentAt: "asc" } },
    },
  });
  if (!incident) return null;
  return {
    ...toIncidentDTO(incident),
    events: incident.events.map(toEventDTO),
    notifications: incident.notifications.map(toNotificationDTO),
  };
}
