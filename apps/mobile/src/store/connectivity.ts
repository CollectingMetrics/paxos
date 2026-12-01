// Connectivity view state.
// serverOk/serverLatencyMs are written by (health/serverPing), socket by (realtime/socket).
// Not persisted.
import { create } from "zustand";

export type SocketState = "off" | "connecting" | "on";

export interface ConnectivityState {
  /** null = unknown yet (NetInfo not reported). */
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
  serverOk: boolean | null;
  serverLatencyMs: number | null;
  socket: SocketState;

  setNet: (n: { isConnected: boolean | null; isInternetReachable: boolean | null }) => void;
  setServerOk: (ok: boolean | null) => void;
  setServerLatencyMs: (ms: number | null) => void;
  /** Convenience for serverPing: both at once. */
  setServer: (ok: boolean, latencyMs: number | null) => void;
  setSocket: (socket: SocketState) => void;
}

export const useConnectivity = create<ConnectivityState>()((set) => ({
  isConnected: null,
  isInternetReachable: null,
  serverOk: null,
  serverLatencyMs: null,
  socket: "off",
  setNet: ({ isConnected, isInternetReachable }) => set({ isConnected, isInternetReachable }),
  setServerOk: (serverOk) => set({ serverOk }),
  setServerLatencyMs: (serverLatencyMs) => set({ serverLatencyMs }),
  setServer: (serverOk, serverLatencyMs) => set({ serverOk, serverLatencyMs }),
  setSocket: (socket) => set({ socket }),
}));

/**
 * True when we positively know the server can't be reached (unknown counts as maybe-online).
 * NetInfo's internet probe is a third-party check that gives false negatives (captive DNS, blocked probe host),
 * so it only counts when we also have no live evidence of our own server (socket on / last ping ok).
 */
export const isKnownOffline = (
  s: Pick<ConnectivityState, "isConnected" | "isInternetReachable"> & Partial<Pick<ConnectivityState, "socket" | "serverOk">>,
) => {
  if (s.isConnected === false) return true;
  if (s.isInternetReachable !== false) return false;
  return s.socket !== "on" && s.serverOk !== true;
};
