// Auth orchestration for screens: api + SecureStore session + session store. Screens call only these.
// Errors are rethrown as ApiError; show `err.message` (already user-facing, e.g. "Wrong phone/email or password").
import { login, me, refreshToken, register } from "../api/auth";
import { setOnUnauthorized } from "../api/client";
import { normalizeError } from "../api/errors";
import type { RegisterBody, UserDTO } from "../api/types";
import { IS_TESTING_BUILD, SESSION } from "../config";
import { jwtExpiryMs } from "../lib/jwt";
import { syncOngoingNotification } from "../notifications/ongoing";
import { log } from "../lib/log";
import { isSosOpen, useIncident } from "../store/incident";
import { useSession, type SignOutReason } from "../store/session";
import { createMockToken, standaloneAdapter } from "../testing/standaloneAdapter";
import { getToken } from "./session";

export async function loginWith(loginId: string, password: string): Promise<UserDTO> {
  if (IS_TESTING_BUILD) {
    const user = await standaloneAdapter.login(loginId);
    const token = createMockToken(user.id);
    await useSession.getState().signIn(token, user);
    void syncOngoingNotification();
    return user;
  }
  try {
    const res = await login({ login: loginId.trim(), password });
    await useSession.getState().signIn(res.token, res.user);
    void syncOngoingNotification();
    return res.user;
  } catch (e) {
    throw normalizeError(e, { authed: false });
  }
}

export async function registerWith(body: RegisterBody): Promise<UserDTO> {
  if (IS_TESTING_BUILD) {
    const user = await standaloneAdapter.register(body);
    const token = createMockToken(user.id);
    await useSession.getState().signIn(token, user);
    void syncOngoingNotification();
    return user;
  }
  try {
    const res = await register({ name: body.name.trim(), phone: body.phone.trim(), password: body.password });
    await useSession.getState().signIn(res.token, res.user);
    void syncOngoingNotification();
    return res.user;
  } catch (e) {
    throw normalizeError(e, { authed: false });
  }
}

/** GET /auth/me → refresh the stored profile. A 401 goes through the onUnauthorized hook. Never throws. */
export async function refreshMe(): Promise<UserDTO | null> {
  if (IS_TESTING_BUILD) {
    return useSession.getState().user;
  }
  try {
    const user = await me();
    await useSession.getState().setUser(user);
    return user;
  } catch (e) {
    log.debug("refreshMe failed", normalizeError(e).kind);
    return null;
  }
}

type LogoutHook = () => void | Promise<void>;
const logoutHooks = new Set<LogoutHook>();

/**
 * Other modules register their logout cleanup (tracking OFF, dismiss notifications, socket
 * disconnect, purge outbox + user-scoped kv). Hooks run before the session is cleared. Returns an unsubscribe.
 */
export function addLogoutHook(hook: LogoutHook): () => void {
  logoutHooks.add(hook);
  return () => logoutHooks.delete(hook);
}

type SessionEndHook = (reason: SignOutReason) => void | Promise<void>;
const sessionEndHooks = new Set<SessionEndHook>();

/**
 * Cleanup that must run AFTER the session is gone, for a logout and for an expired session alike
 * (stop tracking, disconnect the socket, take the SOS shortcut off the lock screen). Returns an unsubscribe.
 */
export function addSessionEndHook(hook: SessionEndHook): () => void {
  sessionEndHooks.add(hook);
  return () => sessionEndHooks.delete(hook);
}

async function runHooks<A extends unknown[]>(hooks: Set<(...a: A) => void | Promise<void>>, label: string, ...args: A) {
  for (const hook of hooks) {
    try {
      await hook(...args);
    } catch (e) {
      log.warn(`${label} hook failed`, e);
    }
  }
}

/**
 * User-initiated logout. Settings blocks it while an SOS is open; this guard makes sure no other caller can
 * sign out from under an SOS (the outbox would lose its token mid-alert). Resolves false when refused.
 */
export async function logout(): Promise<boolean> {
  if (isSosOpen(useIncident.getState().current)) {
    log.warn("logout refused: an SOS is open");
    return false;
  }
  await runHooks(logoutHooks, "logout"); // token still valid: share_end can still reach the server
  await useSession.getState().signOut("user");
  await runHooks(sessionEndHooks, "session end", "user" as SignOutReason);
  return true;
}

// ---- an expired session must never take the user off an SOS ------------------------------------------
/** Returns true when it handled the 401 itself (an SOS is open): the sign-out is then deferred. */
type SosAuthBlockedHandler = () => boolean;
let sosAuthBlocked: SosAuthBlockedHandler | null = null;
let expiryDeferred = false;

/** Registered by sos/engine: on a 401 during an open SOS it triggers the SMS fallback and keeps the SOS screen. */
export function setSosAuthBlockedHandler(handler: SosAuthBlockedHandler | null): void {
  sosAuthBlocked = handler;
}

/**
 * Session expired (401 on an authed call): clear the token, keep the outbox (scoped by userId),
 * route to Auth with "Session expired". Logout hooks are NOT run: an open SOS keeps tracking locally.
 * While an SOS is open the sign-out is deferred until it ends (`resumeDeferredExpiry`), so the user stays on
 * the SOS screen with the SMS fallback instead of being routed to login.
 */
export async function expireSession(): Promise<void> {
  if (useSession.getState().status === "signedOut") return;
  let handled = false;
  try {
    handled = sosAuthBlocked?.() ?? false;
  } catch (e) {
    log.warn("sos auth-blocked handler failed", e);
  }
  if (handled) {
    if (!expiryDeferred) log.info("session expired (401) during SOS: sign-out deferred");
    expiryDeferred = true;
    return;
  }
  expiryDeferred = false;
  log.info("session expired (401)");
  await useSession.getState().signOut("expired");
  await runHooks(sessionEndHooks, "session end", "expired" as SignOutReason);
}

/** Called by sos/engine when the SOS ends: apply a sign-out that was deferred during it. */
export async function resumeDeferredExpiry(): Promise<void> {
  if (!expiryDeferred) return;
  expiryDeferred = false;
  await expireSession();
}

// ---- auto-renewing session ------------------------------------------------------------------------------
let refreshing: Promise<boolean> | null = null;
let lastRefreshAttemptAt = 0;

/**
 * (decision): on boot and on every foreground, swap a still-valid token for a fresh 7-day one once it
 * has less than SESSION.refreshWhenRemainingMs left. An already-expired token can't be refreshed: that goes
 * through `expireSession` (deferred during an SOS). Single-flight, throttled, never throws.
 * Resolves true when a new token was stored.
 */
export function refreshSession(opts: { force?: boolean; now?: number } = {}): Promise<boolean> {
  if (IS_TESTING_BUILD) return Promise.resolve(false);
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const now = opts.now ?? Date.now();
    if (useSession.getState().status !== "signedIn") return false;
    const token = await getToken();
    if (!token) return false;
    const exp = jwtExpiryMs(token);
    if (exp !== null && exp <= now) {
      await expireSession();
      return false;
    }
    if (!opts.force && exp !== null && exp - now > SESSION.refreshWhenRemainingMs) return false;
    if (!opts.force && now - lastRefreshAttemptAt < SESSION.minRefreshIntervalMs) return false;
    lastRefreshAttemptAt = now;
    try {
      const res = await refreshToken();
      if (!res?.token) return false;
      await useSession.getState().setToken(res.token);
      if (res.user) await useSession.getState().setUser(res.user);
      log.info("session refreshed");
      return true;
    } catch (e) {
      // 401 → onUnauthorized → expireSession already ran. Network errors: try again next foreground.
      log.debug("session refresh failed", normalizeError(e).kind);
      return false;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Test seam only. */
export function __resetAuthActionsForTests(): void {
  // The SOS handler is registered once at engine import; keep it.
  expiryDeferred = false;
  refreshing = null;
  lastRefreshAttemptAt = 0;
}

/** Called once by bootstrap in the UI runtime: route every authed 401 to `expireSession`. Not used headless. */
export function installUnauthorizedHandler(): void {
  setOnUnauthorized(() => expireSession());
}
