// Foreground return handler.
import { AppState, type AppStateStatus } from "react-native";
import { refreshSession } from "../auth/actions";
import { hydrateFromKv } from "../db/hydrate";
import { log } from "../lib/log";
import { flush } from "../outbox";
import { checkAll } from "../permissions";
import { checkShareExpiry } from "../share/service";
import { refreshIncident } from "../sos/engine";
import { reconcile } from "../tracking/engine";

let isListening = false;

export function startAppStateListener(): () => void {
  if (isListening) return () => {};
  isListening = true;

  let lastState = AppState.currentState;
  const sub = AppState.addEventListener("change", (next: AppStateStatus) => {
    if (next === "active" && lastState !== "active") {
      log.debug("appState: active transition, refreshing state");
      void (async () => {
        // kv first (the background task may have written), then the read-only status refresh:
        // no restore, no tracking restart here; reconcile only restarts a task that actually died.
        await hydrateFromKv().catch(() => undefined);
        await Promise.allSettled([
          refreshSession(),
          checkAll(),
          reconcile(),
          flush(),
          refreshIncident(),
          checkShareExpiry(),
        ]);
      })();
    }
    lastState = next;
  });

  return () => {
    sub.remove();
    isListening = false;
  };
}
