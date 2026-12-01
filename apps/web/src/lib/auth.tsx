import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
// No socket import here: this module is on the /login chunk, and socket.io loads only with the dashboard.
import { api, isAuthError, resetSession, setUnauthorizedHandler, tokenStore } from "./api";
import type { AuthErrorCode } from "./types";

export interface AuthUser {
  id: string;
  role: "USER" | "RESPONDER";
  name: string;
  phone?: string;
  email?: string;
}

/** Why the responder was sent back to /login (shown once on the login page). */
export type SessionEndReason = AuthErrorCode | null;

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  /** The last /auth/me attempt failed for a network reason; we keep the session and retry. */
  offline: boolean;
  sessionEnded: SessionEndReason;
  login: (login: string, password: string) => Promise<AuthUser>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

const RETRY_MS = [2000, 4000, 8000, 15000];

/**
 * The session cookie is HttpOnly, so the page can't tell whether one exists. This non-secret flag
 * ("a responder signed in on this browser") decides whether the boot-time /auth/me is worth sending, so
 * first-time visitors and guardians never fire a request that can only 401.
 */
const SESSION_HINT_KEY = "safetrack.session";
const sessionHint = {
  get: () => {
    try {
      return localStorage.getItem(SESSION_HINT_KEY) === "1";
    } catch {
      return true; // storage blocked: ask the server
    }
  },
  set: (on: boolean) => {
    try {
      if (on) localStorage.setItem(SESSION_HINT_KEY, "1");
      else localStorage.removeItem(SESSION_HINT_KEY);
    } catch {
      /* ignore */
    }
  },
};
/** The guardian page is public and never uses the responder session. */
const isPublicPath = () => window.location.pathname.startsWith("/t/");

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [sessionEnded, setSessionEnded] = useState<SessionEndReason>(null);
  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;

  const logout = useCallback(() => {
    // The server clears the HttpOnly cookie. Send it before dropping the in-memory fallback token.
    api("/auth/logout", { method: "POST" }).catch(() => {
      /* offline or an older server: the local session ends anyway */
    });
    resetSession();
    sessionHint.set(false);
    setUser(null);
  }, []);

  // Any 401 on an authenticated request (or socket auth rejection) ends the session.
  useEffect(() => {
    setUnauthorizedHandler((code) => {
      // Nobody signed in (boot-time /auth/me without a cookie, a late request after logout): nothing to end.
      if (!userRef.current) return;
      resetSession();
      sessionHint.set(false);
      setSessionEnded(code);
      setUser(null);
      setLoading(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // The session is an HttpOnly cookie the page can't see, so ask the server who we are
  // (only when this browser has signed in before, and never on the public guardian page).
  useEffect(() => {
    if (isPublicPath() || !sessionHint.get()) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = () => {
      api<AuthUser>("/auth/me")
        .then((u) => {
          if (cancelled) return;
          setOffline(false);
          if (u.role === "RESPONDER") {
            setUser(u);
            void refreshSession();
          } else {
            resetSession();
            sessionHint.set(false);
            setUser(null);
          }
          setLoading(false);
        })
        .catch((e) => {
          if (cancelled) return;
          if (isAuthError(e)) {
            // A 401 here just means "not signed in" (no cookie, or it expired): show the login page quietly.
            resetSession();
            sessionHint.set(false);
            setUser(null);
            setLoading(false);
            return;
          }
          // Network blip / server restarting: keep the session and try again (never log out on this).
          setOffline(true);
          timer = setTimeout(check, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
        });
    };
    check();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // A dashboard left open for days keeps renewing its session.
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => void refreshSession(), 6 * 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [user]);

  const login = async (loginInput: string, password: string): Promise<AuthUser> => {
    // `web: true` (+ the X-SafeTrack-Client header api always sends) asks for the HttpOnly cookie.
    const data = await api<{ token?: unknown; user: AuthUser }>("/auth/login", {
      method: "POST",
      json: { login: loginInput, password, web: true },
    });

    resetSession();
    if (data.user.role !== "RESPONDER") {
      api("/auth/logout", { method: "POST" }).catch(() => {});
      throw new Error("This account is for mobile users. Please use the SafeTrack mobile app.");
    }

    // An API without cookie auth still returns the JWT: keep it in memory only, as the bearer fallback.
    if (typeof data.token === "string" && data.token.length > 0) tokenStore.set(data.token);
    sessionHint.set(true);
    setSessionEnded(null);
    setUser(data.user);
    return data.user;
  };

  return (
    <AuthContext.Provider value={{ user, loading, offline, sessionEnded, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

/**
 * Renew the session (the server re-issues the cookie; an older server returns a fresh token,
 * kept in memory), so a responder who keeps the dashboard open is never logged out mid-shift.
 * Servers without the route answer 404, which is ignored.
 */
async function refreshSession() {
  try {
    const data = await api<{ token?: unknown }>("/auth/refresh", { method: "POST" });
    if (typeof data?.token === "string" && data.token.length > 0) tokenStore.set(data.token);
  } catch {
    /* older server, or offline: the current token stays */
  }
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, offline } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-bg text-fg-muted" role="status" aria-live="polite">
        <span className="text-subhead">{offline ? "Can't reach the server. Retrying…" : "Checking your session…"}</span>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}
