// Periodic diagnostics for a screen (Home's safety status chip). Runs every `HEALTH.refreshEveryMs`
// (60 s) only while the app is in the foreground, refreshes once on return to the foreground, never overlaps
// runs, and uses the quick path (no /health request when the socket or NetInfo already answers it).
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { HEALTH } from "../config";
import { log } from "../lib/log";
import { runDiagnostics, type DiagnosticsReport } from "./diagnostics";

export interface DiagnosticsLoop {
  report: DiagnosticsReport | null;
  loading: boolean;
  /** Run now (e.g. after the tracking mode or SOS state changed). Coalesced with a run in flight. */
  refresh: () => Promise<void>;
}

export function useDiagnosticsLoop(opts: { everyMs?: number; quick?: boolean } = {}): DiagnosticsLoop {
  const everyMs = opts.everyMs ?? HEALTH.refreshEveryMs;
  const quick = opts.quick ?? true;
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    setLoading(true);
    const p = runDiagnostics({ quick })
      .then((r) => {
        if (mounted.current) setReport(r);
      })
      .catch((e: unknown) => log.warn("health: diagnostics failed", e))
      .finally(() => {
        inFlight.current = null;
        if (mounted.current) setLoading(false);
      });
    inFlight.current = p;
    return p;
  }, [quick]);

  useEffect(() => {
    mounted.current = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      void refresh();
      timer = setInterval(() => void refresh(), everyMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    // currentState can be "unknown"/null right after launch on Android: only a known background pauses.
    if (AppState.currentState !== "background") start();
    const sub = AppState.addEventListener("change", (s) => (s === "active" ? start() : stop()));
    return () => {
      mounted.current = false;
      sub.remove();
      stop();
    };
  }, [refresh, everyMs]);

  return { report, loading, refresh };
}
