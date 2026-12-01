// Audit 04 web #2 (dashboard alarm, reconnect, 401) and the cookie-session client (D4).
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch } from "./test/fetch";
import { lastSocket, socketIoMock, sockets } from "./test/fakeSocket";
import type { ResponderIncidentListItem } from "./lib/types";

vi.mock("socket.io-client", () => socketIoMock);
vi.mock("./components/LiveMap", () => ({ LiveMap: () => <div data-testid="map" /> }));

const alarmMock = vi.hoisted(() => {
  // A stable snapshot: useSyncExternalStore loops if getState returns a new object each call.
  const snapshot = { unlocked: true, muted: false, ringing: false };
  return {
  subscribe: () => () => {},
  getState: () => snapshot,
  setRinging: (_on: boolean) => {},
  playEmergencyChime: () => {},
  probe: () => {},
  unlock: () => {},
  isMuted: () => false,
  setMuted: (_m: boolean) => {},
  isUnlocked: () => true,
  };
});
vi.mock("./lib/alarm", () => ({ alarm: alarmMock }));

const RESPONDER = { id: "r1", role: "RESPONDER", name: "Asha Responder", email: "responder@safetrack.local" };

const incident = (id: string, name: string): ResponderIncidentListItem => ({
  id,
  status: "ACTIVE",
  trigger: "BUTTON",
  triggeredAt: new Date().toISOString(),
  graceUntil: new Date().toISOString(),
  activatedAt: new Date().toISOString(),
  acknowledgedAt: null,
  resolvedAt: null,
  responderName: null,
  outcome: null,
  user: { id: `u-${id}`, name, phone: "+919800000000" },
  start: { lat: 12.97, lng: 77.59 },
  lastPosition: null,
  unacknowledgedSeconds: 5,
});

/** A responder with a valid cookie session (/auth/me answers without any token in the page). */
function server(state: { open: ResponderIncidentListItem[]; incidentsStatus?: number }) {
  return mockFetch((url, init) => {
    const method = init.method ?? "GET";
    if (url.pathname === "/api/auth/me") return json(200, RESPONDER);
    if (url.pathname === "/api/auth/refresh" && method === "POST") return json(200, { ok: true });
    if (url.pathname === "/api/auth/logout" && method === "POST") return new Response(null, { status: 204 });
    if (url.pathname === "/api/responder/incidents") {
      if (state.incidentsStatus === 401) return json(401, { error: { code: "TOKEN_EXPIRED", message: "Expired" } });
      return json(200, url.searchParams.get("scope") === "open" ? state.open : []);
    }
    return undefined;
  });
}

async function openDashboard() {
  const { App } = await import("./App");
  localStorage.setItem("safetrack.session", "1"); // signed in on this browser before (boot probe)
  window.history.pushState(null, "", "/dashboard");
  render(<App />);
  // Shell + dashboard share one responder socket.
  await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(0));
  return lastSocket();
}

beforeEach(() => {
  vi.resetModules();
  sockets.length = 0;
  localStorage.clear();
});

describe("Dashboard realtime", () => {
  it("incident:new rings the alarm and adds the row", async () => {
    const ringing = vi.spyOn(alarmMock, "setRinging");
    const state = { open: [] as ResponderIncidentListItem[] };
    server(state);
    const socket = await openDashboard();
    socket.serverEmit("connect");
    expect(await screen.findByText(/No open alerts|no open|All clear/i)).toBeInTheDocument();

    const inc = incident("inc-new", "Priya Sharma");
    state.open = [inc];
    socket.serverEmit("incident:new", { ...inc, userName: "Priya Sharma" });

    expect(ringing).toHaveBeenLastCalledWith(true);
    // The row arrives with the debounced refetch.
    expect((await screen.findAllByText("Priya Sharma")).length).toBeGreaterThan(0);
  });

  it("a reconnect refetches and rings for an ACTIVE incident it hadn't seen", async () => {
    const ringing = vi.spyOn(alarmMock, "setRinging");
    const state = { open: [] as ResponderIncidentListItem[] };
    const fetchSpy = server(state);
    const socket = await openDashboard();
    socket.serverEmit("connect");
    await screen.findByText(/No open alerts|no open|All clear/i);
    expect(ringing).not.toHaveBeenCalledWith(true);

    // The SOS fired while the socket was down: no incident:new ever arrives.
    socket.serverEmit("disconnect");
    state.open = [incident("inc-missed", "Meera Rao")];
    const before = fetchSpy.mock.calls.length;
    socket.serverEmit("connect");

    expect((await screen.findAllByText("Meera Rao")).length).toBeGreaterThan(0);
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(before);
    expect(ringing).toHaveBeenLastCalledWith(true);
  });

  it("a 401 sends the responder back to /login with the reason", async () => {
    const state: { open: ResponderIncidentListItem[]; incidentsStatus?: number } = { open: [] };
    server(state);
    const socket = await openDashboard();
    socket.serverEmit("connect");
    await screen.findByText(/No open alerts|no open|All clear/i);

    state.incidentsStatus = 401;
    socket.serverEmit("connect"); // any authenticated request that comes back 401

    expect(await screen.findByRole("heading", { name: "Responder sign-in" })).toBeInTheDocument();
    expect(screen.getByText(/Your session expired/)).toBeInTheDocument();
    expect(window.location.pathname).toBe("/login");
    expect(socket.connected).toBe(false); // the responder socket is torn down
  });

  it("a socket auth rejection also ends the session", async () => {
    server({ open: [] });
    const socket = await openDashboard();
    socket.serverEmit("connect_error", new Error("TOKEN_REVOKED"));
    expect(await screen.findByText(/You were signed out on this device/)).toBeInTheDocument();
  });
});

describe("cookie session client", () => {
  it("deletes the legacy localStorage token on load and never stores a new one", async () => {
    localStorage.setItem("safetrack.token", "old.jwt.value");
    const fetchSpy = mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return json(401, { error: { code: "UNAUTHORIZED", message: "No session" } });
      if (url.pathname === "/api/auth/login" && init.method === "POST") {
        return json(200, { token: "fallback.jwt", user: RESPONDER });
      }
      if (url.pathname === "/api/responder/incidents") return json(200, []);
      return undefined;
    });
    const { App } = await import("./App");
    expect(localStorage.getItem("safetrack.token")).toBeNull();

    window.history.pushState(null, "", "/login");
    render(<App />);
    // Never signed in on this browser: no /auth/me probe that could only 401.
    await screen.findByRole("heading", { name: "Responder sign-in" });
    expect(fetchSpy.mock.calls.some(([u]) => String(u) === "/api/auth/me")).toBe(false);
    expect(screen.queryByText(/session/i)).toBeNull();

    const { default: userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Email or phone"));
    await user.type(screen.getByLabelText("Email or phone"), "responder@safetrack.local");
    await user.type(screen.getByLabelText("Password"), "pw-123456");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await vi.waitFor(() => expect(window.location.pathname).toBe("/dashboard"));

    const loginCall = fetchSpy.mock.calls.find(([u]) => String(u) === "/api/auth/login")!;
    const loginInit = loginCall[1] as RequestInit;
    expect(loginInit.credentials).toBe("include");
    expect(new Headers(loginInit.headers).get("X-SafeTrack-Client")).toBe("web");
    expect(JSON.parse(String(loginInit.body))).toMatchObject({ web: true });

    // Every later request: cookie + client header, and the in-memory bearer fallback while the server sends one.
    await vi.waitFor(() =>
      expect(fetchSpy.mock.calls.some(([u]) => String(u).startsWith("/api/responder/incidents"))).toBe(true),
    );
    const listInit = fetchSpy.mock.calls.find(([u]) => String(u).startsWith("/api/responder/incidents"))![1] as RequestInit;
    expect(listInit.credentials).toBe("include");
    expect(new Headers(listInit.headers).get("X-SafeTrack-Client")).toBe("web");
    expect(new Headers(listInit.headers).get("Authorization")).toBe("Bearer fallback.jwt");
    expect(Object.keys(localStorage).filter((k) => k.includes("token"))).toEqual([]);
    expect(localStorage.getItem("safetrack.session")).toBe("1"); // only a non-secret flag

    // Socket.io sends the cookie too.
    await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    expect(lastSocket().opts.withCredentials).toBe(true);
  });

  it("logout calls POST /api/auth/logout and returns to /login", async () => {
    const fetchSpy = server({ open: [] });
    await openDashboard();
    const { default: userEvent } = await import("@testing-library/user-event");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("heading", { name: "Responder sign-in" })).toBeInTheDocument();
    const logout = fetchSpy.mock.calls.find(([u]) => String(u) === "/api/auth/logout");
    expect(logout).toBeDefined();
    expect((logout![1] as RequestInit).method).toBe("POST");
    expect((logout![1] as RequestInit).credentials).toBe("include");
    expect(localStorage.getItem("safetrack.session")).toBeNull();
  });

  it("a stale cookie on boot (401 from /auth/me) shows the login page quietly", async () => {
    localStorage.setItem("safetrack.session", "1");
    mockFetch((url) =>
      url.pathname === "/api/auth/me" ? json(401, { error: { code: "TOKEN_EXPIRED", message: "Expired" } }) : undefined,
    );
    const { App } = await import("./App");
    window.history.pushState(null, "", "/dashboard");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Responder sign-in" })).toBeInTheDocument();
    expect(screen.queryByText(/session expired/i)).toBeNull();
    expect(localStorage.getItem("safetrack.session")).toBeNull();
  });
});
