/**
 * CANONICAL wire contracts. The server is the source of truth;
 * apps/mobile/src/api/types.ts and apps/web/src/lib/types.ts mirror these shapes. Change only via the orchestrator.
 * Times on the wire are ISO-8601 strings (UTC). IDs are UUID v4.
 */

export type Role = "USER" | "RESPONDER";
export type IncidentStatus = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE" | "RESOLVED" | "CANCELLED";
export type Outcome = "SAFE" | "ASSISTED" | "FALSE_ALARM" | "ESCALATED_112";
export type Trigger = "APP_BUTTON" | "NOTIFICATION_ACTION";

// ── incident events + dispatch marker ──────────────────────────────────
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
  /** Guardian dispatch finished (note: "2 sent, 1 failed"). Written exactly once per incident. */
  | "DISPATCHED"
  /** No guardian can be reached (none linked to Telegram, or every delivery failed after all retries). */
  | "NO_GUARDIAN_REACHABLE"
  /** SOS pressed again while an incident older than 10 min is still open; guardians re-alerted. */
  | "RETRIGGERED";

/** The only event types the public guardian page ever receives (REST). Actor names and notes are stripped. */
export const PUBLIC_EVENT_TYPES = [
  "CREATED",
  "ACTIVATED",
  "ACKNOWLEDGED",
  "EN_ROUTE",
  "RESOLVED",
  "CANCELLED",
  "ESCALATED",
] as const satisfies readonly IncidentEventType[];

export interface IncidentDTO {
  id: string;
  status: IncidentStatus;
  trigger: string;
  triggeredAt: string;
  graceUntil: string;
  activatedAt: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  /** When guardian dispatch finished; null while PENDING, or ACTIVE and not yet dispatched. */
  dispatchedAt: string | null;
  responderName: string | null;
  outcome: string | null;
}

export interface IncidentEventDTO {
  id: number;
  type: IncidentEventType;
  /** "USER" | "SYSTEM" | "RESPONDER:<name>"; on the public page responder names are reduced to "RESPONDER". */
  actor: string;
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

export interface IncidentDetailDTO extends IncidentDTO {
  events: IncidentEventDTO[];
  notifications: NotificationDTO[];
}

// ── POST /api/incidents ─────────────────────────────────────────────────
export interface IncidentIn {
  id: string;
  lat: number | null;
  lng: number | null;
  /** metres */
  accuracy?: number | null;
  /** 0–100 */
  battery?: number | null;
  /** When the fix (lat/lng) was taken. Used as the point's recordedAt, never triggeredAt. */
  fixAt?: string | null;
  triggeredAt: string;
  trigger?: Trigger;
}

// ── GET /api/public/track/:token[?since=<ISO>] ──────────────────────────
export interface PublicPositionDTO {
  lat: number;
  lng: number;
  accuracy: number | null;
  battery: number | null;
  recordedAt: string;
}
/** 200 */
export interface PublicTrackDTO {
  user: { firstName: string };
  /** Incident shares only (absent on personal shares): who to call. */
  contact?: { firstName: string; phone: string };
  /** Only when the fix is not older than the share (see tracking.routes.ts). */
  position: PublicPositionDTO | null;
  /** Oldest → newest. With `?since=` only points recorded after `since`. */
  trail: { lat: number; lng: number; recordedAt: string }[];
  share: { expiresAt: string; endedAt: string | null };
  incident: { id: string; status: IncidentStatus; triggeredAt: string; events: IncidentEventDTO[] } | null;
}
/** 410: the link existed but has ended. Unknown token → 404 `{ error: { code: "SHARE_NOT_FOUND" } }`. */
export interface PublicTrackEndedDTO {
  ended: true;
  reason: "RESOLVED" | "CANCELLED" | "EXPIRED";
  /** Present when reason = RESOLVED. */
  outcome?: string | null;
  endedAt: string;
  /** First name only (already public on the live response), so the end screen can say who is safe. */
  firstName?: string;
}

// ── Socket.io (server → client) ─────────────────────────────────────────
export interface IncidentUpdateEvent {
  id: string;
  status: IncidentStatus;
  /** Kept for existing clients; identical to `lastEvent`. */
  event: IncidentEventDTO;
  /** The event that caused this update, so clients can patch without refetching. */
  lastEvent: IncidentEventDTO;
}
export interface NotificationUpdateEvent {
  incidentId: string;
  notification: NotificationDTO;
}
export type IncidentNewEvent = IncidentDTO & { userName: string };
export interface ShareEndedEvent {
  id: string;
}

// ── session ─────────────────────────────────────────────────────────────
/** Every 401 body carries one of these codes; socket `connect_error.message` uses the same strings. */
export type AuthErrorCode = "TOKEN_EXPIRED" | "TOKEN_REVOKED" | "UNAUTHORIZED";
export interface UserDTO {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  role: Role;
}
/** POST /api/auth/login · /register · /refresh (refresh: valid bearer → fresh 7-day token). */
export interface AuthResponse {
  token: string;
  user: UserDTO;
}
/** JWT payload. `tv` = User.tokenVersion at issue time; a mismatch → 401 TOKEN_REVOKED. */
export interface JwtClaims {
  sub: string;
  role: Role;
  name: string;
  tv: number;
  iat: number;
  exp: number;
}
export interface ApiErrorBody {
  error: { code: string; message: string };
}

// ── guardian linking ────────────────────────────────────────────────────
/** GET /api/guardians[] · POST /api/guardians · POST /api/guardians/:id/link (re-issues a single-use 24 h link). */
export interface GuardianDTO {
  id: string;
  name: string;
  phone: string | null;
  linked: boolean;
  /** Only while a single-use link is pending (not used, not expired); otherwise null. */
  telegramLink: string | null;
  createdAt: string;
  /** Telegram display name of the linked chat. */
  telegramName: string | null;
  linkedAt: string | null;
  linkExpiresAt: string | null;
}

/** GET /api/health. 200 when ok, 503 otherwise (DB down, or the grace loop stalled > 10 s). */
export interface HealthDTO {
  ok: boolean;
  db: "up" | "down";
  /** Telegram long-polling state. Reported only; never fails the check. */
  telegram: "off" | "starting" | "polling" | "error";
  /** Why Telegram isn't working, when it isn't (see TelegramIssue in modules/notify/telegram.ts). Absent when fine. */
  telegramIssue?: "not_configured" | "invalid_token" | "conflict" | "network" | "username_mismatch" | "other";
  /** SOS job liveness. `graceTickAgeMs` = ms since the 5 s activation sweep last completed. */
  jobs: { running: boolean; graceTickAgeMs: number | null; ok: boolean };
  time: string;
}

// ── web session cookie (decision) ──────────────────────────────
/**
 * The web dashboard authenticates with an HttpOnly cookie; the mobile app keeps `Authorization: Bearer`.
 *
 * - Cookie `st_session` = the same JWT as the bearer token (claims incl. `tv`), `HttpOnly; SameSite=Strict; Path=/`,
 * `Secure` in production, Max-Age 7 days.
 * - Set by `POST /api/auth/login` when the body has `"web": true` OR the request carries `X-SafeTrack-Client: web`,
 * and only for RESPONDER accounts. The response is then `{ user }` (no `token`: page scripts never see it).
 * A USER account logging in on the web gets `{ user }` with no cookie (the dashboard tells them to use the app).
 * - `POST /api/auth/refresh` authenticated by the cookie renews the cookie and answers `{ user }`.
 * - `POST /api/auth/logout` → 204 always: clears the cookie and, when the caller is authenticated, bumps
 * `User.tokenVersion` (revokes every token of that account, web and mobile) and disconnects its sockets.
 * - `requireAuth` and the Socket.io handshake accept the bearer header (checked first) OR the cookie
 * (the browser sends it on the same-origin handshake; `auth.token` may be omitted).
 * - CSRF: SameSite=Strict, plus every cookie-authenticated non-GET/HEAD/OPTIONS request must carry
 * `X-SafeTrack-Client: web`, otherwise 403 `{ error: { code: "CSRF_REJECTED" } }`. Bearer requests are unaffected.
 */
export const SESSION_COOKIE = "st_session";
export const CLIENT_HEADER = "X-SafeTrack-Client";
export const WEB_CLIENT = "web";
export interface LoginIn {
  login: string;
  password: string;
  /** Ask for the HttpOnly session cookie instead of a token in the body. */
  web?: boolean;
}
/** cookie login / refresh response (no token). */
export interface WebAuthResponse {
  user: UserDTO;
}

/** `DELETE /api/auth/me` (USER only) → 204; 409 `SOS_OPEN` while an SOS is open; 403 for responders. */

/** web request: responder incident list items (GET /api/responder/incidents) carry this flag (additive). */
export interface ResponderListFlags {
  /** True when the incident has a NO_GUARDIAN_REACHABLE event and no guardian alert was ever delivered. */
  noGuardianReachable: boolean;
}
