// Session view state. Source of truth is SecureStore via src/auth/session; these actions persist there.
// Screens read this store; they call src/auth/actions (loginWith/registerWith/logout), not these actions directly.
import { create } from "zustand";
import type { UserDTO } from "../api/types";
import { clearSession, clearToken, restoreSession, saveSession, saveToken, saveUser } from "../auth/session";
import { kv } from "../db/kv";
import { jwtExpiryMs } from "../lib/jwt";
import { resetForUser } from "../outbox";

export type SessionStatus = "loading" | "signedOut" | "signedIn";
/** Why we're signed out, so the Auth screen can show "Session expired, please log in again". */
export type SignOutReason = "user" | "expired";

export interface SessionState {
  status: SessionStatus;
  user: UserDTO | null;
  /** JWT `exp` in epoch ms, or null. Drives the "log in again soon" banner. */
  tokenExp: number | null;
  signedOutReason: SignOutReason | null;

  /** Cold start: read SecureStore → signedIn / signedOut. */
  restore(): Promise<void>;
  signIn(token: string, user: UserDTO): Promise<void>;
  signOut(reason?: SignOutReason): Promise<void>;
  setUser(user: UserDTO): Promise<void>;
  /** A refreshed token for the same user (keeps the outbox and the user as they are, clears an AUTH block). */
  setToken(token: string): Promise<void>;
}

export const useSession = create<SessionState>()((set, get) => ({
  status: "loading",
  user: null,
  tokenExp: null,
  signedOutReason: null,

  async restore() {
    const s = await restoreSession();
    if (s?.user) {
      await resetForUser(s.user.id);
    }
    set(
      s
        ? { status: "signedIn", user: s.user, tokenExp: jwtExpiryMs(s.token), signedOutReason: null }
        : { status: "signedOut", user: null, tokenExp: null, signedOutReason: null },
    );
  },

  async signIn(token, user) {
    await saveSession(token, user);
    await resetForUser(user.id);
    set({ status: "signedIn", user, tokenExp: jwtExpiryMs(token), signedOutReason: null });
  },

  async signOut(reason = "user") {
    // Update the UI first so a slow/failed SecureStore delete can't leave the user "signed in".
    set({ status: "signedOut", user: null, tokenExp: null, signedOutReason: reason });
    if (reason === "expired") {
      // Keep the cached profile + session.userId (SOS rows keep their owner; SMS escape hatch can sign).
      await clearToken();
      return;
    }
    await clearSession();
    await kv.del("session.userId");
  },

  async setToken(token) {
    if (get().status !== "signedIn") return;
    await saveToken(token);
    set({ tokenExp: jwtExpiryMs(token) });
    const user = get().user;
    if (user) await resetForUser(user.id); // same user → unblock AUTH + reset backoff
  },

  async setUser(user) {
    if (get().status !== "signedIn") return;
    set({ user });
    await saveUser(user);
  },
}));
