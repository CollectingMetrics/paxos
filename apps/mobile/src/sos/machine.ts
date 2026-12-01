import type { IncidentStatus } from "../api/types";
import type { IncidentPhase } from "../store/incident";

// Pure SOS lifecycle reducer. sos/engine.ts drives every phase/status change through it.
//
// IDLE ─TRIGGER→ QUEUED ─SERVER_ACK→ PENDING ─GRACE_EXPIRED→ ACTIVE → ACKNOWLEDGED → EN_ROUTE → RESOLVED
// │ CANCEL_REQUESTED(!left) → CANCELLED_LOCAL
// │ CANCEL_REQUESTED(left) → CANCEL_QUEUED ─SERVER_CANCEL_ACK→ CANCELLED | RESOLVED
//
// Truthfulness rules:
// - GRACE_EXPIRED never produces ACTIVE without a server ack: the phone never claims "alert sent" on its own.
// - A server status never moves an incident backwards (out-of-order socket/poll), and an open server status
// never undoes a CANCEL_QUEUED (the server still says PENDING until the cancel lands).

export type MachineEvent =
  | { type: "TRIGGER" }
  | { type: "SERVER_ACK"; status: IncidentStatus; graceUntil: string }
  | { type: "CANCEL_REQUESTED"; hasLeftPhone: boolean }
  /** `status: null` = the server answered 404/409 (already terminal): the engine refetches the real status. */
  | { type: "SERVER_CANCEL_ACK"; status: IncidentStatus | null }
  | { type: "GRACE_EXPIRED" }
  | { type: "SERVER_UPDATE"; status: IncidentStatus; graceUntil?: string | null }
  | { type: "RESET" };

export type MachinePhase = "IDLE" | IncidentPhase;

export interface MachineState {
  phase: MachinePhase;
  status: IncidentStatus | null;
  serverAcked: boolean;
  graceUntil: string | null;
}

export const INITIAL_MACHINE_STATE: MachineState = {
  phase: "IDLE",
  status: null,
  serverAcked: false,
  graceUntil: null,
};

const TERMINAL: readonly MachinePhase[] = ["RESOLVED", "CANCELLED", "CANCELLED_LOCAL"];
export const isTerminalMachinePhase = (p: MachinePhase) => TERMINAL.includes(p);

/** Server status order; terminal statuses share the top rank. */
export const STATUS_RANK: Record<IncidentStatus, number> = {
  PENDING: 1,
  ACTIVE: 2,
  ACKNOWLEDGED: 3,
  EN_ROUTE: 4,
  RESOLVED: 5,
  CANCELLED: 5,
};

const isTerminalStatus = (s: IncidentStatus) => s === "RESOLVED" || s === "CANCELLED";
const rankOf = (s: IncidentStatus | null) => (s ? STATUS_RANK[s] : 0);

/** Pure state reducer for the SOS local lifecycle. Returns the same object when nothing changes. */
export function sosReducer(state: MachineState, event: MachineEvent): MachineState {
  switch (event.type) {
    case "TRIGGER":
      if (!(state.phase === "IDLE" || isTerminalMachinePhase(state.phase))) {
        return state; // double-trigger guard
      }
      return { phase: "QUEUED", status: null, serverAcked: false, graceUntil: null };

    case "SERVER_ACK": {
      if (state.phase === "IDLE" || isTerminalMachinePhase(state.phase)) return state;
      if (state.phase === "CANCEL_QUEUED") {
        // Keep "Cancelling…", but remember the server has it (the queued cancel can now be sent).
        // A late reply to an earlier attempt must not move the status backwards.
        const status = rankOf(state.status) > STATUS_RANK[event.status] ? state.status : event.status;
        return { ...state, status, serverAcked: true, graceUntil: event.graceUntil };
      }
      const keepLocal = rankOf(state.status) > STATUS_RANK[event.status];
      return {
        phase: keepLocal ? state.phase : event.status,
        status: keepLocal ? state.status : event.status,
        serverAcked: true,
        graceUntil: event.graceUntil,
      };
    }

    case "CANCEL_REQUESTED":
      if (state.phase === "IDLE" || isTerminalMachinePhase(state.phase)) return state;
      // "Never left the phone" can't be true once the server has confirmed the SOS: treat it as a real cancel.
      if (!event.hasLeftPhone && !state.serverAcked && state.phase !== "CANCEL_QUEUED") {
        return { ...state, phase: "CANCELLED_LOCAL", status: "CANCELLED" };
      }
      return state.phase === "CANCEL_QUEUED" ? state : { ...state, phase: "CANCEL_QUEUED" };

    case "SERVER_CANCEL_ACK": {
      if (state.phase === "IDLE" || isTerminalMachinePhase(state.phase)) return state;
      // 404/409 = already terminal. Before activation that means it was cancelled; afterwards, resolved.
      const status: IncidentStatus =
        event.status ?? (state.status === null || state.status === "PENDING" ? "CANCELLED" : "RESOLVED");
      return { ...state, phase: status, status, serverAcked: true };
    }

    case "GRACE_EXPIRED":
      // Only a server-acked PENDING may advance locally. Unacked stays QUEUED ("Not sent yet").
      if (state.phase === "PENDING" && state.serverAcked) {
        return { ...state, phase: "ACTIVE", status: "ACTIVE" };
      }
      return state;

    case "SERVER_UPDATE": {
      if (state.phase === "CANCELLED_LOCAL") return state; // nothing ever left the phone
      if (rankOf(event.status) < rankOf(state.status)) return state; // out-of-order packet
      const graceUntil = event.graceUntil ?? state.graceUntil;
      if (state.phase === "CANCEL_QUEUED" && !isTerminalStatus(event.status)) {
        if (state.status === event.status && state.serverAcked && state.graceUntil === graceUntil) return state;
        return { ...state, status: event.status, serverAcked: true, graceUntil };
      }
      if (state.phase === event.status && state.status === event.status && state.serverAcked && state.graceUntil === graceUntil) {
        return state;
      }
      return { phase: event.status, status: event.status, serverAcked: true, graceUntil };
    }

    case "RESET":
      return INITIAL_MACHINE_STATE;

    default:
      return state;
  }
}
