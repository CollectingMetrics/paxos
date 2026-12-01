// Tracking view state.
// Written by tracking/engine, outbox/flush (via outbox/index), share. Hydrated from kv by db/hydrate.ts.
// Stores hold plain state + setters only: no side effects, no imports of feature modules.
import { create } from "zustand";
import type { TrackingMode } from "../api/types";

export interface ShareInfo {
  id: string;
  url: string;
  expiresAt: string;
}

export interface Fix {
  lat: number;
  lng: number;
  acc: number | null;
  /** ms epoch of the fix */
  at: number;
}

export interface UploadError {
  at: number;
  message: string;
}

export interface TrackingState {
  mode: TrackingMode;
  taskRunning: boolean;
  share: ShareInfo | null;
  lastFix: Fix | null;
  lastUploadOkAt: number | null;
  lastUploadError: UploadError | null;
  outboxCount: number;
  /** "AUTH" while the outbox is blocked by a 401. */
  uploadBlocked: "AUTH" | null;

  setMode: (mode: TrackingMode) => void;
  setTaskRunning: (running: boolean) => void;
  setShare: (share: ShareInfo | null) => void;
  setLastFix: (fix: Fix | null) => void;
  setLastUploadOkAt: (at: number | null) => void;
  setLastUploadError: (err: UploadError | null) => void;
  setOutboxCount: (n: number) => void;
  setUploadBlocked: (b: "AUTH" | null) => void;
  /** Merge several fields at once (hydration). */
  patch: (p: Partial<TrackingData>) => void;
  reset: () => void;
}

export type TrackingData = Omit<
  TrackingState,
  | "setMode"
  | "setTaskRunning"
  | "setShare"
  | "setLastFix"
  | "setLastUploadOkAt"
  | "setLastUploadError"
  | "setOutboxCount"
  | "setUploadBlocked"
  | "patch"
  | "reset"
>;

const initial: TrackingData = {
  mode: "OFF",
  taskRunning: false,
  share: null,
  lastFix: null,
  lastUploadOkAt: null,
  lastUploadError: null,
  outboxCount: 0,
  uploadBlocked: null,
};

export const useTracking = create<TrackingState>()((set) => ({
  ...initial,
  setMode: (mode) => set({ mode }),
  setTaskRunning: (taskRunning) => set({ taskRunning }),
  setShare: (share) => set({ share }),
  setLastFix: (lastFix) => set({ lastFix }),
  setLastUploadOkAt: (lastUploadOkAt) => set({ lastUploadOkAt }),
  setLastUploadError: (lastUploadError) => set({ lastUploadError }),
  setOutboxCount: (outboxCount) => set({ outboxCount }),
  setUploadBlocked: (uploadBlocked) => set({ uploadBlocked }),
  patch: (p) => set(p),
  reset: () => set(initial),
}));
