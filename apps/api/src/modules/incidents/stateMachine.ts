import { conflict } from "../../lib/errors.js";

/**
 * Incident state machine. Pure: no DB, no I/O.
 *
 * (none) ──create──► PENDING
 * PENDING ──cancel(user)──► CANCELLED
 * PENDING ──activate(system, grace expired)──► ACTIVE
 * ACTIVE ──ack──► ACKNOWLEDGED ──enroute──► EN_ROUTE (ACTIVE may also go straight to EN_ROUTE)
 * ACTIVE | ACKNOWLEDGED | EN_ROUTE ──resolve(responder) / userSafe(user)──► RESOLVED
 * Anything else → 409 INVALID_TRANSITION.
 */
export type IncidentStatus = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE" | "RESOLVED" | "CANCELLED";
export type IncidentAction = "create" | "activate" | "cancel" | "userSafe" | "ack" | "enroute" | "resolve";

export const OPEN_STATUSES = ["PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"] as const satisfies readonly IncidentStatus[];
export const LIVE_STATUSES = ["ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"] as const satisfies readonly IncidentStatus[];

export const isOpen = (s: IncidentStatus) => (OPEN_STATUSES as readonly string[]).includes(s);
export const isLive = (s: IncidentStatus) => (LIVE_STATUSES as readonly string[]).includes(s);

const TABLE: Record<IncidentAction, Partial<Record<IncidentStatus | "NONE", IncidentStatus>>> = {
  create: { NONE: "PENDING" },
  activate: { PENDING: "ACTIVE" },
  cancel: { PENDING: "CANCELLED" },
  userSafe: { ACTIVE: "RESOLVED", ACKNOWLEDGED: "RESOLVED", EN_ROUTE: "RESOLVED" },
  ack: { ACTIVE: "ACKNOWLEDGED" },
  enroute: { ACTIVE: "EN_ROUTE", ACKNOWLEDGED: "EN_ROUTE" },
  resolve: { ACTIVE: "RESOLVED", ACKNOWLEDGED: "RESOLVED", EN_ROUTE: "RESOLVED" },
};

/** Next status, or throws AppError 409 INVALID_TRANSITION. `status` is null only for `create`. */
export function transition(status: IncidentStatus | null, action: IncidentAction): IncidentStatus {
  const next = TABLE[action][status ?? "NONE"];
  if (!next) {
    throw conflict(
      status ? `This SOS is already ${status.toLowerCase().replace("_", " ")} and can't be changed that way` : "Incident not found",
      "INVALID_TRANSITION",
    );
  }
  return next;
}

export const canTransition = (status: IncidentStatus | null, action: IncidentAction) =>
  TABLE[action][status ?? "NONE"] !== undefined;
