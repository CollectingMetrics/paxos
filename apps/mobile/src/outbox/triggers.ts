// Flush triggers for the UI runtime.
// The location-task wake trigger lives in tracking/onLocations.ts; the SOS urgent trigger in sos/engine.ts.
// Also feeds the NetInfo slice of store/connectivity.
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { AppState, type AppStateStatus } from "react-native";
import { OUTBOX } from "../config";
import { log } from "../lib/log";
import { useConnectivity } from "../store/connectivity";
import type { FlushOptions, FlushResult } from "./flush";
import type { OutboxCounts } from "./repo";

export interface TriggerDeps {
  flush: (opts?: FlushOptions) => Promise<FlushResult>;
  count: () => Promise<OutboxCounts>;
  resetBackoff: () => Promise<void>;
  /** Injected in tests. */
  netInfo?: Pick<typeof NetInfo, "addEventListener" | "fetch">;
  appState?: Pick<typeof AppState, "addEventListener" | "currentState">;
  intervalMs?: number;
}

export function createTriggers(deps: TriggerDeps) {
  const netInfo = deps.netInfo ?? NetInfo;
  const appState = deps.appState ?? AppState;
  const everyMs = deps.intervalMs ?? OUTBOX.foregroundFlushEveryMs;

  let started = false;
  let unsubNet: (() => void) | null = null;
  let appSub: { remove: () => void } | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastReachable: boolean | null = null;

  const fire = (why: string, opts?: FlushOptions) => {
    deps.flush(opts).catch((e: unknown) => log.warn("outbox trigger flush failed", why, e));
  };

  const startTimer = () => {
    if (timer) return;
    timer = setInterval(() => {
      deps
        .count()
        .then((c) => {
          if (c.points + c.incidents + c.cancels + c.shareEnds > 0) fire("interval");
        })
        .catch(() => undefined);
    }, everyMs);
  };
  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  const onNet = (s: Pick<NetInfoState, "isConnected" | "isInternetReachable">) => {
    useConnectivity.getState().setNet({ isConnected: s.isConnected, isInternetReachable: s.isInternetReachable });
    const reachable = s.isInternetReachable;
    const cameBack = lastReachable === false && reachable === true;
    if (reachable !== null) lastReachable = reachable;
    if (cameBack) {
      // Connectivity is back: forget the backoff window and send now.
      deps
        .resetBackoff()
        .catch(() => undefined)
        .finally(() => fire("online"));
    }
  };

  const onAppState = (state: AppStateStatus) => {
    if (state === "active") {
      startTimer();
      fire("active");
    } else {
      stopTimer();
    }
  };

  function start(): void {
    if (started) return;
    started = true;
    unsubNet = netInfo.addEventListener(onNet);
    netInfo
      .fetch()
      .then(onNet)
      .catch(() => undefined);
    appSub = appState.addEventListener("change", onAppState);
    if (appState.currentState === "active") startTimer();
  }

  function stop(): void {
    started = false;
    unsubNet?.();
    unsubNet = null;
    appSub?.remove();
    appSub = null;
    stopTimer();
    lastReachable = null;
  }

  return { start, stop };
}
