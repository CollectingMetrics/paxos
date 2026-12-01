// Incident (SOS) view state.
// Written by sos/engine and realtime. Persisted copy: kv "incident.current" (hydrated by db/hydrate.ts).
import { create } from "zustand";
import type { IncidentEventDTO, IncidentStatus, NotificationDTO } from "../api/types";

/** Phone-only phases + the server statuses. */
export type IncidentPhase = "QUEUED" | "CANCELLED_LOCAL" | "CANCEL_QUEUED" | IncidentStatus;

/** Why the SMS fallback was offered. First reason wins; offered once per incident. */
export type SmsFallbackReason = "OFFLINE" | "NO_ACK" | "REJECTED" | "AUTH" | "NO_GUARDIANS" | "ENQUEUE_FAILED";

export interface SmsFallbackState {
  reason: SmsFallbackReason;
  /** ms epoch */
  at: number;
  /** The SOS screen already took the user to /sos/offline for this incident. */
  presented: boolean;
  /** The composer was already opened automatically (it's opened automatically at most once). */
  autoOpened: boolean;
}

export interface LocalIncident {
  id: string;
  /** Last server status, null until the server acked. */
  status: IncidentStatus | null;
  phase: IncidentPhase;
  /** ISO time the user triggered (phone clock). */
  triggeredAt: string;
  /** Server graceUntil (ISO) once acked. */
  graceUntil: string | null;
  /** Local estimate (ms epoch) used before the ack. */
  localGraceUntil: number | null;
  serverAcked: boolean;
  events: IncidentEventDTO[];
  notifications: NotificationDTO[];
  smsOpened: boolean;
  /** Set when the SMS fallback was triggered. Absent on rows persisted before. */
  fallback?: SmsFallbackState | null;
  /** Battery % at trigger, reused in the SMS. */
  battery?: number | null;
  /** Server outcome once resolved (SAFE | ASSISTED | FALSE_ALARM | ESCALATED_112). */
  outcome?: string | null;
}

export interface IncidentState {
  current: LocalIncident | null;
  skewMs: number;

  setCurrent: (current: LocalIncident | null) => void;
  /** Shallow-merge into `current` (no-op when there is none). */
  patchCurrent: (p: Partial<LocalIncident>) => void;
  setSkewMs: (skewMs: number) => void;
  clear: () => void;
}

export const TERMINAL_PHASES: readonly IncidentPhase[] = ["RESOLVED", "CANCELLED", "CANCELLED_LOCAL"];
export const isTerminalPhase = (p: IncidentPhase) => TERMINAL_PHASES.includes(p);
/** An SOS is in progress (anything not terminal, including unsent and cancelling). */
export const isSosOpen = (c: LocalIncident | null | undefined): c is LocalIncident => !!c && !isTerminalPhase(c.phase);

export const useIncident = create<IncidentState>()((set) => ({
  current: null,
  skewMs: 0,
  setCurrent: (current) => set({ current }),
  patchCurrent: (p) => set((s) => (s.current ? { current: { ...s.current, ...p } } : s)),
  setSkewMs: (skewMs) => set({ skewMs }),
  clear: () => set({ current: null }),
}));
