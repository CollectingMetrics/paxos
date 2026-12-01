import { Prisma, prisma } from "../../db.js";
import { type IncidentDetailDTO, type IncidentDTO, loadIncidentDetail, toIncidentDTO } from "../incidents/dto.js";
import { type IncidentStatus, isLive, LIVE_STATUSES } from "../incidents/stateMachine.js";

/**
 * Read models for the responder dashboard (P4). Responders never see an incident while it is
 * PENDING (grace window): list and detail both leave PENDING out, and an incident cancelled during
 * its grace window (never activated) stays invisible afterwards too.
 *
 * `lastPosition` is the user's live position only while the incident is live. For a closed incident it
 * is the incident's own last point (recordedAt ≤ resolvedAt), or null: never where she is now.
 */
export interface LastPositionDTO {
  lat: number;
  lng: number;
  accuracy: number | null;
  battery: number | null;
  recordedAt: string;
}
export interface ResponderUserDTO {
  id: string;
  name: string;
  phone: string;
}
export interface ResponderIncidentListItem extends IncidentDTO {
  user: ResponderUserDTO;
  start: { lat: number; lng: number } | null;
  lastPosition: LastPositionDTO | null;
  /** Seconds since activation while still ACTIVE (nobody has acknowledged yet); null otherwise. */
  unacknowledgedSeconds: number | null;
  /** web request (additive): NO_GUARDIAN_REACHABLE was recorded and no guardian alert was ever delivered. */
  noGuardianReachable: boolean;
}
export interface ResponderIncidentDetail extends IncidentDetailDTO {
  user: ResponderUserDTO;
  start: { lat: number; lng: number } | null;
  lastPosition: LastPositionDTO | null;
  unacknowledgedSeconds: number | null;
  trail: { lat: number; lng: number; accuracy: number | null; recordedAt: string }[];
}

const CLOSED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CLOSED_LIMIT = 100;
const TRAIL_MAX = 2000;

type UserRow = {
  id: string;
  name: string;
  phone: string;
  lastLat: number | null;
  lastLng: number | null;
  lastAccuracy: number | null;
  lastBattery: number | null;
  lastAt: Date | null;
};
const userSelect = {
  id: true,
  name: true,
  phone: true,
  lastLat: true,
  lastLng: true,
  lastAccuracy: true,
  lastBattery: true,
  lastAt: true,
} as const;

const lastPositionOf = (u: UserRow): LastPositionDTO | null =>
  u.lastLat != null && u.lastLng != null && u.lastAt
    ? { lat: u.lastLat, lng: u.lastLng, accuracy: u.lastAccuracy, battery: u.lastBattery, recordedAt: u.lastAt.toISOString() }
    : null;

type PointRow = { incidentId: string; lat: number; lng: number; accuracy: number | null; battery: number | null; recordedAt: Date };

/** Last point of each (closed) incident, recorded no later than its resolvedAt. One query for the whole list. */
async function lastIncidentPoints(ids: string[]): Promise<Map<string, LastPositionDTO>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.$queryRaw<PointRow[]>`
    SELECT DISTINCT ON (p."incidentId") p."incidentId", p."lat", p."lng", p."accuracy", p."battery", p."recordedAt"
    FROM "LocationPoint" p
    JOIN "Incident" i ON i."id" = p."incidentId"
    WHERE p."incidentId" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
      AND (i."resolvedAt" IS NULL OR p."recordedAt" <= i."resolvedAt")
    ORDER BY p."incidentId", p."recordedAt" DESC`;
  return new Map(
    rows.map((r) => [
      r.incidentId,
      { lat: r.lat, lng: r.lng, accuracy: r.accuracy, battery: r.battery, recordedAt: new Date(r.recordedAt).toISOString() },
    ]),
  );
}

async function lastPositions(incidents: { id: string; status: string; user: UserRow }[]): Promise<Map<string, LastPositionDTO | null>> {
  const closed = incidents.filter((i) => !isLive(i.status as IncidentStatus)).map((i) => i.id);
  const own = await lastIncidentPoints(closed);
  return new Map(incidents.map((i) => [i.id, isLive(i.status as IncidentStatus) ? lastPositionOf(i.user) : (own.get(i.id) ?? null)]));
}

/** Visible to responders = activated at least once (grace passed). PENDING and grace-cancelled are not. */
export const responderVisible = (i: { status: string; activatedAt: Date | null }) => i.status !== "PENDING" && i.activatedAt !== null;

const unackSeconds = (i: { status: string; activatedAt: Date | null }, now = Date.now()) =>
  i.status === "ACTIVE" && i.activatedAt ? Math.max(0, Math.floor((now - i.activatedAt.getTime()) / 1000)) : null;

const startOf = (i: { startLat: number | null; startLng: number | null }) =>
  i.startLat != null && i.startLng != null ? { lat: i.startLat, lng: i.startLng } : null;

const listInclude = {
  user: { select: userSelect },
  events: { where: { type: "NO_GUARDIAN_REACHABLE" }, select: { id: true }, take: 1 },
  notifications: { where: { status: "SENT" as const }, select: { id: true }, take: 1 },
};

export async function listIncidents(scope: "open" | "closed"): Promise<ResponderIncidentListItem[]> {
  const rows =
    scope === "open"
      ? await prisma.incident.findMany({
          where: { status: { in: [...LIVE_STATUSES] } },
          include: listInclude,
          orderBy: { activatedAt: "asc" },
        })
      : await prisma.incident.findMany({
          where: {
            status: { in: ["RESOLVED", "CANCELLED"] },
            activatedAt: { not: null },
            resolvedAt: { gte: new Date(Date.now() - CLOSED_WINDOW_MS) },
          },
          include: listInclude,
          orderBy: { resolvedAt: "desc" },
          take: CLOSED_LIMIT,
        });
  const now = Date.now();
  const positions = await lastPositions(rows);
  const items = rows.map((i) => ({
    ...toIncidentDTO(i),
    user: { id: i.user.id, name: i.user.name, phone: i.user.phone },
    start: startOf(i),
    lastPosition: positions.get(i.id) ?? null,
    unacknowledgedSeconds: unackSeconds(i, now),
    noGuardianReachable: i.events.length > 0 && i.notifications.length === 0,
  }));
  // Open queue: unacknowledged first (oldest = most urgent), then the rest by activation time.
  if (scope === "open") items.sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE"));
  return items;
}

/** null when missing, still PENDING, or cancelled during grace (never visible to responders). */
export async function incidentDetail(id: string): Promise<ResponderIncidentDetail | null> {
  const incident = await prisma.incident.findUnique({ where: { id }, include: { user: { select: userSelect } } });
  if (!incident || !responderVisible(incident)) return null;
  const [detail, points, positions] = await Promise.all([
    loadIncidentDetail(id),
    prisma.locationPoint.findMany({
      where: { incidentId: id },
      orderBy: { recordedAt: "desc" },
      take: TRAIL_MAX,
      select: { lat: true, lng: true, accuracy: true, recordedAt: true },
    }),
    lastPositions([incident]),
  ]);
  if (!detail) return null;
  return {
    ...detail,
    user: { id: incident.user.id, name: incident.user.name, phone: incident.user.phone },
    start: startOf(incident),
    lastPosition: positions.get(incident.id) ?? null,
    unacknowledgedSeconds: unackSeconds(incident),
    trail: points.reverse().map((p) => ({ lat: p.lat, lng: p.lng, accuracy: p.accuracy, recordedAt: p.recordedAt.toISOString() })),
  };
}
