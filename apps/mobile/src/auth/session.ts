// Session persistence: JWT + user in expo-secure-store. No React, no stores:
// safe to import from the API client and from headless background tasks.
// Never use `requireAuthentication` (it would break headless reads). Never log the token.
import * as SecureStore from "expo-secure-store";
import type { UserDTO } from "../api/types";
import { isExpired } from "../lib/jwt";
import { log } from "../lib/log";

export const TOKEN_KEY = "st.token";
export const USER_KEY = "st.user";

// undefined = not loaded yet in this JS runtime; null = loaded, no session.
let token: string | null | undefined;
let user: UserDTO | null | undefined;
// Bumped by save/clear so an in-flight SecureStore read can't overwrite a newer value.
let generation = 0;

function parseUser(raw: string | null): UserDTO | null {
  if (!raw) return null;
  try {
    const u = JSON.parse(raw) as UserDTO;
    return u && typeof u.id === "string" ? u : null;
  } catch {
    return null;
  }
}

/** Memory cache → SecureStore "st.token". Resolves null when signed out or the store can't be read. */
export async function getToken(): Promise<string | null> {
  if (token !== undefined) return token;
  const gen = generation;
  try {
    const value = await SecureStore.getItemAsync(TOKEN_KEY);
    if (gen === generation) token = value;
    return gen === generation ? value : (token ?? null);
  } catch (e) {
    log.warn("session: token read failed", e);
    return null; // don't cache: try again next call
  }
}

/** Memory cache → SecureStore "st.user". */
export async function getUser(): Promise<UserDTO | null> {
  if (user !== undefined) return user;
  const gen = generation;
  try {
    const value = parseUser(await SecureStore.getItemAsync(USER_KEY));
    if (gen === generation) user = value;
    return gen === generation ? value : (user ?? null);
  } catch (e) {
    log.warn("session: user read failed", e);
    return null;
  }
}

export async function getUserId(): Promise<string | null> {
  return (await getUser())?.id ?? null;
}

export async function saveSession(newToken: string, newUser: UserDTO): Promise<void> {
  generation += 1;
  token = newToken;
  user = newUser;
  await SecureStore.setItemAsync(TOKEN_KEY, newToken);
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(newUser));
}

/** Update the stored profile (e.g. after GET /auth/me) without touching the token. */
export async function saveUser(newUser: UserDTO): Promise<void> {
  generation += 1;
  user = newUser;
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(newUser));
}

export async function clearSession(): Promise<void> {
  generation += 1;
  token = null;
  user = null;
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY).catch((e) => log.warn("session: token delete failed", e)),
    SecureStore.deleteItemAsync(USER_KEY).catch((e) => log.warn("session: user delete failed", e)),
  ]);
}

/**
 * Session expired: forget the token but keep the cached profile, so the login screen's SOS escape hatch can
 * still sign the SMS with the user's name and number. A user-initiated logout uses clearSession.
 */
export async function clearToken(): Promise<void> {
  generation += 1;
  token = null;
  await SecureStore.deleteItemAsync(TOKEN_KEY).catch((e) => log.warn("session: token delete failed", e));
}

/** Replace only the token (refresh); the stored profile is untouched. */
export async function saveToken(newToken: string): Promise<void> {
  generation += 1;
  token = newToken;
  await SecureStore.setItemAsync(TOKEN_KEY, newToken);
}

/**
 * Cold-start restore. Returns the stored session if a token and user exist and the
 * token's `exp` is in the future; otherwise null. Does not delete an expired token (the caller decides).
 */
export async function restoreSession(): Promise<{ token: string; user: UserDTO } | null> {
  const [t, u] = await Promise.all([getToken(), getUser()]);
  if (!t || !u || isExpired(t)) return null;
  return { token: t, user: u };
}

/** Test seam only: forget the memory cache (simulates a fresh JS runtime). */
export function __resetSessionCacheForTests(): void {
  token = undefined;
  user = undefined;
  generation += 1;
}
