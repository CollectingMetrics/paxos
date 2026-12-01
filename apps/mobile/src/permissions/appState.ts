// AppState helpers for Settings round-trips.
import { AppState, type AppStateStatus } from "react-native";

/**
 * Resolves `true` when the app comes back to the foreground after having left it
 * (e.g. the user went to a Settings page and pressed Back), or `false` after `timeoutMs`.
 * If the app is already in the background when called, it resolves on the next `active`.
 *
 * Use it when an API resolved while the app was still away (OEM settings activities that live in
 * another task can return a result immediately). The global safety net is `subscribePermissionRecheck`,
 * which re-runs checkAll on every return to the foreground anyway.
 */
export function awaitReturnFromSettings(timeoutMs = 5 * 60_000): Promise<boolean> {
  return new Promise((resolve) => {
    let left = AppState.currentState !== "active";
    let finished = false;
    const sub = AppState.addEventListener("change", (s: AppStateStatus) => {
      if (s !== "active") left = true;
      else if (left) done(true);
    });
    const timer = setTimeout(() => done(false), timeoutMs);
    function done(v: boolean) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sub.remove();
      resolve(v);
    }
  });
}

/** If the app is not in the foreground right now, wait until it is (bounded). */
export async function untilForeground(timeoutMs = 5 * 60_000): Promise<void> {
  if (AppState.currentState === "active") return;
  await awaitReturnFromSettings(timeoutMs);
}
