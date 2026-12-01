// Wire shapes of the API, verified against apps/api/src.
// Pages import from here instead of re-declaring them, so the web can't drift from the server again.

export type Role = "USER" | "RESPONDER";
export type IncidentStatus = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE" | "RESOLVED" | "CANCELLED";
export type Outcome = "SAFE" | "ASSISTED" | "FALSE_ALARM" | "ESCALATED_112";
/** NOTIFIED / NOTIFY_FAILED never reach the public guardian page (REST filters them; the socket doesn't). */
export type IncidentEventType =
  | "CREATED"
  | "ACTIVATED"
  | "CANCELLED"
  | "ACKNOWLEDGED"
  | "EN_ROUTE"
  | "NOTE"
  | "RESOLVED"
  | "ESCALATED"
  | "NOTIFIED"
  | "NOTIFY_FAILED"
  // (overhaul): durable dispatch + re-trigger
  | "DISPATCHED"
  | "NO_GUARDIAN_REACHABLE"
  | "RETRIGGERED";

/** The only event types the public guardian page may show (allowlist, not denylist). */
export const PUBLIC_EVENT_TYPES: ReadonlySet<string> = new Set<IncidentEventType>([
  "CREATED",
  "ACTIVATED",
  "ACKNOWLEDGED",
  "EN_ROUTE",
  "RESOLVED",
  "CANCELLED",
  "ESCALATED",
]);

export const LIVE_STATUSES: readonly IncidentStatus[] = ["ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"];
export const isLive = (s: IncidentStatus) => LIVE_STATUSES.includes(s);

export interface PublicUser {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  role: Role;
}

export interface IncidentDTO {
  id: string;
  status: IncidentStatus;
  trigger: string;
  triggeredAt: string;
  graceUntil: string;
  activatedAt: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  responderName: string | null;
  outcome: Outcome | null;
  /** Set once guardian dispatch has run (always sent by current servers; may be null). */
  dispatchedAt?: string | null;
}

export interface IncidentEventDTO {
  id: number;
  type: IncidentEventType;
  actor: string; // "USER" | "SYSTEM" | "RESPONDER:<name>"
  note: string | null;
  at: string;
}

export interface NotificationDTO {
  id: string;
  guardianId: string;
  guardianName: string;
  channel: "TELEGRAM";
  status: "SENT" | "FAILED";
  attempts: number;
  sentAt: string;
  lastError: string | null;
}

export interface LastPositionDTO {
  lat: number;
  lng: number;
  accuracy: number | null;
  battery: number | null;
  recordedAt: string;
}

/** Note: there is no top-level `userId`; the owner is `user.id`. */
export interface ResponderIncidentListItem extends IncidentDTO {
  user: { id: string; name: string; phone: string };
  start: { lat: number; lng: number } | null;
  /** For CLOSED incidents this is the incident's own last point, or null (B1). */
  lastPosition: LastPositionDTO | null;
  /** Seconds since activation while still ACTIVE, measured on the server at response time; null otherwise. */
  unacknowledgedSeconds: number | null;
  /**
 * Dispatch reached no guardian (server: responder/service.ts). Optional so older servers still work;
 * the detail page also derives it from the NO_GUARDIAN_REACHABLE event.
 */
  noGuardianReachable?: boolean;
}

export interface ResponderIncidentDetail extends ResponderIncidentListItem {
  events: IncidentEventDTO[];
  notifications: NotificationDTO[];
  trail: { lat: number; lng: number; accuracy: number | null; recordedAt: string }[];
}

export interface PublicTrack {
  user: { firstName: string };
  /** Present on incident shares only; powers the guardian page "Call {firstName}" button. */
  contact?: { firstName: string; phone: string } | null;
  position: LastPositionDTO | null;
  trail: { lat: number; lng: number; recordedAt: string }[];
  share: { expiresAt: string; endedAt: string | null };
  incident: { id: string; status: IncidentStatus; triggeredAt: string; events: IncidentEventDTO[] } | null;
}

/** Body of `GET /api/public/track/:token` → 410 for an ended share. */
export interface PublicTrackEnded {
  ended: true;
  reason: "RESOLVED" | "CANCELLED" | "EXPIRED";
  outcome?: Outcome | null;
  /** Lets the end screen use her name after a reload. Optional: older servers omit it. */
  firstName?: string | null;
  endedAt: string;
}

/** `GET /api/health`. */
export interface HealthDTO {
  ok: boolean;
  db: boolean;
  telegram?: boolean;
  jobs?: unknown;
  time: string;
}

/** `code` on 401 bodies and the message of the socket `connect_error`. */
export type AuthErrorCode = "TOKEN_EXPIRED" | "TOKEN_REVOKED" | "UNAUTHORIZED";
export const AUTH_ERROR_CODES: ReadonlySet<string> = new Set<AuthErrorCode>([
  "TOKEN_EXPIRED",
  "TOKEN_REVOKED",
  "UNAUTHORIZED",
]);

/** The server caps trails at 2000 points; the client keeps the same cap for live-appended points. */
export const TRAIL_MAX = 2000;

// ── Socket payloads (server → client only) ──
export interface IncidentNewPayload extends IncidentDTO {
  userName: string;
}
/**
 * `{id, status, lastEvent}`. Older servers send the event as `event`; read it with `updateEvent`.
 */
export interface IncidentUpdatePayload {
  id: string;
  status: IncidentStatus;
  lastEvent?: IncidentEventDTO | null;
  /** @deprecated older name of `lastEvent`. */
  event?: IncidentEventDTO | null;
}
export const updateEvent = (p: IncidentUpdatePayload): IncidentEventDTO | null => p.lastEvent ?? p.event ?? null;
export interface LocationPayload {
  /** Present on responder rooms; absent on `share:*` rooms (guardians don't get the owner's id). */
  userId?: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  battery: number | null;
  recordedAt: string;
}
export interface NotificationUpdatePayload {
  incidentId: string;
  notification: NotificationDTO;
}

/** Append points to a trail, keeping it in time order without duplicates and capped at TRAIL_MAX. */
export function mergeTrail<T extends { recordedAt: string }>(prev: T[], next: T[]): T[] {
  if (next.length === 0) return prev;
  const lastPrev = prev.at(-1)?.recordedAt;
  // Fast path: live points arrive in order, each newer than the last one on the trail.
  const inOrder = next.every((p, i) => (i === 0 ? !lastPrev || p.recordedAt > lastPrev : p.recordedAt > next[i - 1]!.recordedAt));
  if (inOrder) {
    const out = prev.concat(next);
    return out.length > TRAIL_MAX ? out.slice(-TRAIL_MAX) : out;
  }
  const byTime = new Map<string, T>();
  for (const p of prev) byTime.set(p.recordedAt, p);
  for (const p of next) byTime.set(p.recordedAt, p);
  const out = [...byTime.values()].sort((a, b) => (a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : 0));
  return out.length > TRAIL_MAX ? out.slice(-TRAIL_MAX) : out;
}

/** Append an event unless it's already there (REST responses and socket events can both carry it). */
export function withEvent(events: IncidentEventDTO[], event: IncidentEventDTO): IncidentEventDTO[] {
  return events.some((e) => e.id === event.id) ? events : [...events, event];
}
