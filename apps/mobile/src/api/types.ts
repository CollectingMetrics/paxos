// Wire types for the SafeTrack REST API. Single source for the app.
// Mirrors apps/api/src/contracts.ts. Change the server contract first, then this file.
// Times on the wire are ISO-8601 strings (UTC). IDs are UUID v4.

// ── Shared enums ─────────────────────────────────────────────────────────
export type Role = "USER" | "RESPONDER";
export type IncidentStatus = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE" | "RESOLVED" | "CANCELLED";
/** Non-terminal incident statuses. */
export const OPEN_STATUSES = ["PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"] as const;
export type OpenIncidentStatus = (typeof OPEN_STATUSES)[number];
export const isOpenStatus = (s: IncidentStatus | null | undefined): s is OpenIncidentStatus =>
  s != null && (OPEN_STATUSES as readonly string[]).includes(s);
export type TrackingMode = "OFF" | "SHARING" | "SOS";
export type Trigger = "APP_BUTTON" | "NOTIFICATION_ACTION";
export type Outcome = "SAFE" | "ASSISTED" | "FALSE_ALARM" | "ESCALATED_112";
export type NotifStatus = "SENT" | "FAILED";

// ── Errors ───────────────────────────────────────────────────────────────
/** Every non-2xx body from the API. `message` is user-readable. */
export interface ApiErrorBody {
  error: { code: string; message: string };
}
/** `code` on every 401 body and on socket `connect_error.message`. */
export type AuthErrorCode = "TOKEN_EXPIRED" | "TOKEN_REVOKED" | "UNAUTHORIZED";
export const AUTH_ERROR_CODES: readonly AuthErrorCode[] = ["TOKEN_EXPIRED", "TOKEN_REVOKED", "UNAUTHORIZED"];

// ── Existing endpoints ───────────────────────────────────────────────────
export interface UserDTO {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  role: Role;
}
export interface GuardianDTO {
  id: string;
  name: string;
  phone: string | null;
  linked: boolean;
  /** Only while a single-use link is pending (not used, not expired); otherwise null. */
  telegramLink: string | null;
  createdAt: string;
  /** Telegram display name of the linked chat (optional so older servers / cached lists still parse). */
  telegramName?: string | null;
  linkedAt?: string | null;
  /** When the pending single-use link stops working (24 h). */
  linkExpiresAt?: string | null;
}
export interface AuthResponse {
  token: string;
  user: UserDTO;
}
/**
 * `POST /api/auth/refresh` with a still-valid bearer token → a fresh 7-day token (claim `tv` = tokenVersion).
 * The phone relies on `token` only; `user` is used when present (same shape as login/register).
 */
export interface RefreshResponse {
  token: string;
  user?: UserDTO;
}
export interface RegisterBody {
  name: string;
  phone: string;
  password: string;
}
export interface LoginBody {
  /** Phone number or email. */
  login: string;
  password: string;
}
export interface AddGuardianBody {
  name: string;
  phone?: string;
}
export interface TestGuardianResult {
  sent: boolean;
  error?: string;
}
export interface HealthDTO {
  ok: boolean;
  db: "up" | "down";
  time: string;
}

// ── New in ────────────────────────────────────────────────────────────
export interface LocationPointIn {
  id: string;
  lat: number;
  lng: number;
  accuracy?: number | null;
  battery?: number | null;
  recordedAt: string;
}
export interface PostLocationsResult {
  accepted: string[];
  mode: TrackingMode;
  incidentStatus: IncidentStatus | null;
}
export interface CreateShareResult {
  id: string;
  url: string;
  expiresAt: string;
}
export interface CurrentShareDTO {
  id: string;
  expiresAt: string;
}
export interface IncidentIn {
  id: string;
  lat: number | null;
  lng: number | null;
  /** Metres. */
  accuracy?: number | null;
  /** 0–100. */
  battery?: number | null;
  /** ISO time of the fix in lat/lng. The server uses it as the point's recordedAt (never triggeredAt). */
  fixAt?: string | null;
  triggeredAt: string;
  trigger: Trigger;
}
export interface IncidentDTO {
  id: string;
  status: IncidentStatus;
  trigger: Trigger;
  triggeredAt: string;
  graceUntil: string;
  activatedAt: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  responderName: string | null;
  outcome: Outcome | null;
  /** Set once guardian dispatch finished (null while pending; optional until every server sends it). */
  dispatchedAt?: string | null;
}
export interface CancelIncidentResult {
  status: IncidentStatus;
}
/** IncidentEvent.type values (adds DISPATCHED, NO_GUARDIAN_REACHABLE, RETRIGGERED). */
export type IncidentEventType =
  | "CREATED"
  | "ACTIVATED"
  | "CANCELLED"
  | "ACKNOWLEDGED"
  | "EN_ROUTE"
  | "NOTE"
  | "RESOLVED"
  | "NOTIFIED"
  | "NOTIFY_FAILED"
  | "ESCALATED"
  | "DISPATCHED"
  | "NO_GUARDIAN_REACHABLE"
  | "RETRIGGERED";
export interface IncidentEventDTO {
  id: number;
  /** One of IncidentEventType; typed as string so an unknown future type never breaks parsing. */
  type: IncidentEventType | (string & {});
  actor: string;
  note: string | null;
  at: string;
}
export interface NotificationDTO {
  id: string;
  guardianId: string;
  guardianName: string;
  channel: "TELEGRAM";
  status: NotifStatus;
  attempts: number;
  sentAt: string;
  lastError: string | null;
}
export interface IncidentDetailDTO extends IncidentDTO {
  events: IncidentEventDTO[];
  notifications: NotificationDTO[];
}
export interface PublicTrackDTO {
  user: { firstName: string };
  position: { lat: number; lng: number; accuracy: number | null; battery: number | null; recordedAt: string } | null;
  /** Last 30 min, or since the incident started. */
  trail: { lat: number; lng: number; recordedAt: string }[];
  share: { expiresAt: string; endedAt: string | null };
  incident: { id: string; status: IncidentStatus; triggeredAt: string; events: IncidentEventDTO[] } | null;
}

// ── Socket.io events (server → client) ───────────────────────────────────
export interface LocationEvent {
  userId: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  battery: number | null;
  recordedAt: string;
}
export type IncidentNewEvent = IncidentDTO & { userName: string };
/** `incident:update`. `lastEvent` is the name; `event` is the older name. Read either. */
export interface IncidentUpdateEvent {
  id: string;
  status: IncidentStatus;
  lastEvent?: IncidentEventDTO | null;
  event?: IncidentEventDTO | null;
}
/** `notification:update` (server shape is canonical). */
export interface NotificationUpdateEvent {
  incidentId: string;
  notification: NotificationDTO;
}
export interface ShareEndedEvent {
  id: string;
}
