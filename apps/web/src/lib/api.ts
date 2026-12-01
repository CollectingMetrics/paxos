// Thin fetch wrapper. Same origin in dev (Vite proxy) and prod (served by the API).
import { AUTH_ERROR_CODES, type AuthErrorCode } from "./types";

/** Pre- builds kept the JWT here. (D4): the web session is an HttpOnly cookie; this key is deleted on load. */
const LEGACY_TOKEN_KEY = "safetrack.token";
try {
  localStorage.removeItem(LEGACY_TOKEN_KEY);
} catch {
  /* storage blocked: nothing to migrate */
}

/** Tells the API this is the web dashboard, so it uses the `st_session` cookie. */
export const CLIENT_HEADER = "X-SafeTrack-Client";
export const CLIENT_NAME = "web";

/**
 * transition: the session lives in the HttpOnly `st_session` cookie. While an older API still returns a
 * token in the login/refresh body, it is kept in memory only (never storage) and sent as a bearer fallback.
 * A reload without the cookie means signing in again, which is the intended trade-off.
 */
let memoryToken: string | null = null;
export const tokenStore = {
  get: () => memoryToken,
  set: (t: string) => {
    memoryToken = t;
  },
  clear: () => {
    memoryToken = null;
  },
};

// ── Session reset hooks ──
// The socket module registers its disconnect here, so auth (on the /login chunk) never imports socket.io.
const sessionResetHooks = new Set<() => void>();
export function onSessionReset(fn: () => void) {
  sessionResetHooks.add(fn);
  return () => {
    sessionResetHooks.delete(fn);
  };
}
export function resetSession() {
  tokenStore.clear();
  sessionResetHooks.forEach((fn) => fn());
}

export class ApiError extends Error {
  constructor(
    /** HTTP status, or 0 when the request never got a response (offline, DNS, server down). */
    public status: number,
    public code: string,
    message: string,
    /** The parsed response body, for callers that need more than `error.code` (e.g. 's 410). */
    public body: unknown = null,
  ) {
    super(message);
  }
}

export const isAuthError = (e: unknown) => e instanceof ApiError && e.status === 401;

// ── Global "session is no longer valid" hook ──
type UnauthorizedHandler = (code: AuthErrorCode) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

/** AuthProvider registers this once; it logs out and sends the responder back to /login. */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  unauthorizedHandler = handler;
}

/** Called by REST (401 on an authenticated request) and by the responder socket (`connect_error`). */
export function notifyUnauthorized(code: string) {
  const normalized: AuthErrorCode = AUTH_ERROR_CODES.has(code) ? (code as AuthErrorCode) : "UNAUTHORIZED";
  unauthorizedHandler?.(normalized);
}

// Requests where a 401 means "wrong input", not "session ended".
const NO_SESSION_PATHS = ["/auth/login", "/auth/register", "/auth/logout"];

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = tokenStore.get();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  headers.set(CLIENT_HEADER, CLIENT_NAME);
  if (init.json !== undefined) headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers,
      credentials: "include",
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(0, "NETWORK_ERROR", "Can't reach the SafeTrack server. Check your connection.");
  }

  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const code: string = data?.error?.code ?? data?.code ?? "HTTP_ERROR";
    // The AuthProvider ignores this when nobody is signed in (e.g. the boot-time /auth/me without a cookie).
    if (res.status === 401 && !NO_SESSION_PATHS.includes(path)) notifyUnauthorized(code);
    // A proxy with the API down answers 502/503/504 without our JSON body: treat that like being offline.
    if ((res.status === 502 || res.status === 503 || res.status === 504) && data == null) {
      throw new ApiError(0, "NETWORK_ERROR", "The SafeTrack server isn't responding. Retrying…");
    }
    throw new ApiError(res.status, code, data?.error?.message ?? res.statusText, data);
  }
  return data as T;
}
