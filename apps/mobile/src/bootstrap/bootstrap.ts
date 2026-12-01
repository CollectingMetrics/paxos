// Cold-start hydration and app bootstrap.
import { installUnauthorizedHandler, refreshMe, refreshSession } from "../auth/actions";
import { hydrateFromKv } from "../db/hydrate";
import { setOnboardingDoneListener } from "../db/onboarding";
import { getDb } from "../db/sqlite";
import { fetchGuardians } from "../guardians/service";
import { log } from "../lib/log";
import {
  ensureChannels,
  installNotificationHandler,
  installNotificationResponseListener,
  syncOngoingNotification,
} from "../notifications";
import { flush, startTriggers } from "../outbox";
import { checkAll, subscribePermissionRecheck } from "../permissions";
import { startSocketSync } from "../realtime/socket";
import { restoreShare } from "../share/service";
import { restoreSos } from "../sos/engine";
import { useGuardians } from "../store/guardians";
import { useSession } from "../store/session";
import { startAppStateListener } from "./appState";
import { installSessionCleanup } from "./sessionCleanup";

let initialized = false;

export async function bootstrap(): Promise<void> {
  if (initialized) return;
  initialized = true;

  try {
    // 1. Initialize SQLite database & migrations
    await getDb();

    // 2. Restore user session from SecureStore
    await useSession.getState().restore();

    // 3. Hydrate state from kv
    await Promise.allSettled([
      hydrateFromKv(),
      useGuardians.getState().hydrateFromCache(),
    ]);

    // 4. Register lifecycle hooks & listeners
    installUnauthorizedHandler();
    startAppStateListener();
    subscribePermissionRecheck();
    startSocketSync();
    setOnboardingDoneListener(() => void syncOngoingNotification());
    installSessionCleanup(); // Tracking, share, socket, outbox, notifications on logout / expiry

    // 5. Non-blocking background initialization
    void (async () => {
      try {
        await Promise.allSettled([
          ensureChannels(),
          installNotificationHandler(),
          checkAll(),
        ]);
        installNotificationResponseListener();
        startTriggers();
        // An SOS left in kv resumes even when the session expired (rows keep their owner; SMS fallback).
        void restoreSos();
        if (useSession.getState().status === "signedIn") {
          await refreshSession(); // Renew before other authed calls
          await flush();
          await Promise.allSettled([
            refreshMe(),
            fetchGuardians({ silent: true }),
            restoreShare(),
          ]);
        } else {
          await flush();
        }
        // The right ongoing notification for the restored state (ready only when onboarding is done).
        await syncOngoingNotification({ force: true });
      } catch (err) {
        log.warn("bootstrap: background sync failed", err);
      }
    })();
  } catch (err) {
    log.error("bootstrap: critical initialization error", err);
  }
}
