// What happens to tracking, the share, the socket, the outbox and notifications when a session ends
// Registered once by bootstrap (UI runtime).
//
// Never interferes with an SOS: logout refuses while one is open, an expired session is deferred until the SOS
// ends, and every step below re-checks and skips tracking/share/outbox work if an SOS is open anyway.
//
// Logout (user): before sign-out (token still valid): stop the share (queue share_end) → tracking OFF → one
// bounded flush so share_end reaches the server → purge points/SOS rows (unsent share_end rows
// are kept for a re-login of the same user) → clear user-scoped kv + stores.
// after sign-out: disconnect socket → dismiss all notifications → ongoing notification = none.
// Expired (401): after sign-out: stop the share (share_end stays queued, sent after the same user signs in
// again) → tracking OFF (uploads would only 401) → disconnect socket → ongoing = none.
// The outbox is kept (rows are scoped by user id).
import { addLogoutHook, addSessionEndHook } from "../auth/actions";
import { kv, type KvKey } from "../db/kv";
import { log } from "../lib/log";
import { dismissAllSafeTrackNotifications } from "../notifications/protect";
import { syncOngoingNotification } from "../notifications/ongoing";
import { flush, purgeForLogout } from "../outbox";
import { disconnectSocket } from "../realtime/socket";
import { stopShare } from "../share/service";
import { useGuardians } from "../store/guardians";
import { isSosOpen, useIncident } from "../store/incident";
import type { SignOutReason } from "../store/session";
import { useTracking } from "../store/tracking";
import { ensureMode } from "../tracking/engine";

/** Upper bound for the logout flush (share_end); logout must not hang offline. */
export const LOGOUT_FLUSH_MS = 4000;

/** Account data on the device that must not outlive a logout (guardian phones, last location, SOS state). */
const USER_KV_KEYS: KvKey[] = [
  "fix.last",
  "guardians.cache",
  "incident.current",
  "share.current",
  "tracking.sosSince",
  "tracking.desired",
];

const sosOpen = () => isSosOpen(useIncident.getState().current);

async function step(label: string, fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (e) {
    log.warn(`session cleanup: ${label} failed`, e);
  }
}

function bounded<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** Logout, before the token is cleared. */
export async function beforeLogout(): Promise<void> {
  if (sosOpen()) return;
  await step("stop share", () => stopShare());
  await step("tracking off", () => ensureMode("OFF"));
  await step("flush", () => bounded(flush(), LOGOUT_FLUSH_MS));
  await step("purge outbox", () => purgeForLogout());
  await step("clear kv", async () => {
    for (const k of USER_KV_KEYS) await kv.del(k);
  });
  useGuardians.setState({ guardians: [], loadedAt: null, error: null });
  useIncident.getState().clear();
  useTracking.getState().reset();
}

/** Logout or expiry, after the session is gone. */
export async function afterSessionEnd(reason: SignOutReason): Promise<void> {
  if (reason === "expired" && !sosOpen()) {
    await step("stop share", () => stopShare());
    await step("tracking off", () => ensureMode("OFF"));
  }
  disconnectSocket();
  if (reason === "user") await dismissAllSafeTrackNotifications();
  await syncOngoingNotification({ force: true }); // signed out → no SOS shortcut on the lock screen
}

let installed = false;

export function installSessionCleanup(): void {
  if (installed) return;
  installed = true;
  addLogoutHook(beforeLogout);
  addSessionEndHook(afterSessionEnd);
}

