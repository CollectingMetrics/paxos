// SOS engine tests (audit 04_correctness 1–7). Real outbox + kv on node:sqlite; api, GPS, battery,
// SMS and the tracking FGS are mocked.
import { AppState } from "react-native";
import { openTestDb, type TestDb } from "../db/testing/nodeSqlite";

jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: jest.fn(() => () => undefined), fetch: jest.fn(async () => ({})) },
}));
const mockDb: { current: TestDb | null } = { current: null };
jest.mock("../db/sqlite", () => {
  const actual = jest.requireActual("../db/sqlite");
  return { ...actual, getDb: jest.fn(async () => mockDb.current) };
});
const mockUser: { id: string | null } = { id: "u1" };
jest.mock("../auth/session", () => ({
  getUserId: jest.fn(async () => mockUser.id),
  getUser: jest.fn(async () => ({ id: "u1", name: "Priya Sharma", phone: "+919876543210", email: null, role: "USER" })),
  getToken: jest.fn(async () => "tok"),
  clearSession: jest.fn(async () => undefined),
  clearToken: jest.fn(async () => undefined),
  restoreSession: jest.fn(async () => null),
  saveSession: jest.fn(async () => undefined),
  saveToken: jest.fn(async () => undefined),
  saveUser: jest.fn(async () => undefined),
}));
jest.mock("../api/incidents", () => ({
  createIncident: jest.fn(),
  cancelIncident: jest.fn(),
  getCurrentIncident: jest.fn(async () => null),
}));
jest.mock("../api/locations", () => ({
  postLocations: jest.fn(async (pts: { id: string }[]) => ({ accepted: pts.map((p) => p.id), mode: "SOS", incidentStatus: "PENDING" })),
}));
jest.mock("../api/shares", () => ({ endShare: jest.fn(async () => undefined) }));
jest.mock("../api/auth", () => ({ login: jest.fn(), me: jest.fn(), register: jest.fn(), refreshToken: jest.fn() }));
jest.mock("../tracking/engine", () => ({ ensureMode: jest.fn(async () => undefined) }));
jest.mock("../notifications/local", () => ({ notifyLocal: jest.fn(async () => undefined) }));
jest.mock("../notifications/ongoing", () => ({ syncOngoingNotification: jest.fn(async () => undefined) }));
jest.mock("expo-battery", () => ({ getBatteryLevelAsync: jest.fn(async () => 0.42) }));
jest.mock("expo-location", () => ({ getLastKnownPositionAsync: jest.fn(async () => null) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => jest.requireActual("crypto").randomUUID() }));
jest.mock("expo-sms", () => ({ isAvailableAsync: jest.fn(async () => true), sendSMSAsync: jest.fn(async () => ({ result: "unknown" })) }));

/* eslint-disable import/first */
import * as SMS from "expo-sms";
import * as Location from "expo-location";
import * as incidentsApi from "../api/incidents";
import type { IncidentDTO, IncidentDetailDTO, NotificationDTO } from "../api/types";
import { expireSession, __resetAuthActionsForTests } from "../auth/actions";
import { kv } from "../db/kv";
import { migrate } from "../db/sqlite";
import { __setSkewForTests } from "../lib/time";
import * as outbox from "../outbox";
import { attachHandlers } from "../realtime/socket";
import { useConnectivity } from "../store/connectivity";
import { useGuardians } from "../store/guardians";
import { useIncident, type LocalIncident } from "../store/incident";
import { useSession } from "../store/session";
import { useTracking } from "../store/tracking";
import { syncOngoingNotification } from "../notifications/ongoing";
import { ensureMode } from "../tracking/engine";
import {
  __testing,
  cancelSos,
  countdownEndsAt,
  refreshIncident,
  restoreSos,
  triggerSos,
} from "./engine";
/* eslint-enable import/first */

type AnyMock = jest.Mock<any, any>;
const m = (f: unknown) => f as AnyMock;
const api = {
  create: m(incidentsApi.createIncident),
  cancel: m(incidentsApi.cancelIncident),
  current: m(incidentsApi.getCurrentIncident),
};

const dto = (id: string, status: IncidentDTO["status"] = "PENDING", extra: Partial<IncidentDTO> = {}): IncidentDTO => ({
  id,
  status,
  trigger: "APP_BUTTON",
  triggeredAt: new Date().toISOString(),
  graceUntil: new Date(Date.now() + 5000).toISOString(),
  activatedAt: null,
  acknowledgedAt: null,
  resolvedAt: null,
  responderName: null,
  outcome: null,
  ...extra,
});
const detail = (id: string, status: IncidentDTO["status"]): IncidentDetailDTO => ({ ...dto(id, status), events: [], notifications: [] });
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const netErr = { kind: "network", retriable: true, message: "offline" };

beforeAll(() => {
  for (const k of ["log", "warn", "error", "info", "debug"] as const) jest.spyOn(console, k).mockImplementation(() => undefined);
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockDb.current = openTestDb();
  await migrate(mockDb.current);
  mockUser.id = "u1";
  __testing.reset();
  __resetAuthActionsForTests();
  __setSkewForTests(0);
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true, writable: true });
  useIncident.setState({ current: null });
  useTracking.getState().reset();
  useConnectivity.setState({ isConnected: true, isInternetReachable: true, socket: "off" });
  useGuardians.setState({
    guardians: [
      { id: "g1", name: "Amma", phone: "+919000000001", linked: true, telegramLink: null, createdAt: "" },
      { id: "g2", name: "Ravi", phone: "+919000000002", linked: false, telegramLink: null, createdAt: "" },
    ],
  });
  useSession.setState({
    status: "signedIn",
    user: { id: "u1", name: "Priya Sharma", phone: "+919876543210", email: null, role: "USER" },
  });
  api.create.mockImplementation(async (b: { id: string }) => dto(b.id));
  api.cancel.mockImplementation(async () => ({ status: "CANCELLED" }));
  api.current.mockImplementation(async () => null);
  m(Location.getLastKnownPositionAsync).mockImplementation(async () => null);
});

afterEach(async () => {
  __testing.reset();
  await tick(5);
  await __testing.persisted();
  mockDb.current!.close();
});

const queuedIds = async () =>
  (await mockDb.current!.getAllAsync<{ id: string }>("SELECT id FROM outbox ORDER BY id")).map((r) => r.id);

// ─── 1. triggerSos ──────────────────────────────────────────────────────────
describe("triggerSos", () => {
  it("sets the store synchronously, so the caller can navigate without awaiting", () => {
    const p = triggerSos();
    expect(useIncident.getState().current).toMatchObject({ phase: "QUEUED", serverAcked: false });
    return p;
  });

  it("double trigger is a no-op (same incident, one row)", async () => {
    const a = triggerSos();
    const b = triggerSos();
    const [ia, ib] = await Promise.all([a, b]);
    expect(ib.id).toBe(ia.id);
    await tick(10);
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it("POSTs the incident even when GPS and the foreground service never resolve", async () => {
    m(Location.getLastKnownPositionAsync).mockImplementation(() => new Promise(() => undefined));
    m(ensureMode).mockImplementation(() => new Promise(() => undefined));
    const inc = await triggerSos();
    await tick(10);
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ id: inc.id, battery: 42 }));
    expect(useIncident.getState().current).toMatchObject({ id: inc.id, phase: "PENDING", serverAcked: true });
  });

  it("a fresh fix is sent with fixAt + accuracy; a fix older than 2 min is not sent as the location", async () => {
    const fresh = { lat: 12.97, lng: 77.59, acc: 8, at: Date.now() - 30_000 };
    useTracking.getState().setLastFix(fresh);
    await triggerSos();
    await tick(10);
    expect(api.create.mock.calls[0][0]).toMatchObject({
      lat: 12.97,
      lng: 77.59,
      accuracy: 8,
      fixAt: new Date(fresh.at).toISOString(),
    });

    useIncident.setState({ current: null });
    useTracking.getState().setLastFix({ lat: 1, lng: 2, acc: 5, at: Date.now() - 3 * 60_000 });
    await triggerSos();
    await tick(10);
    expect(api.create.mock.calls[1][0]).toMatchObject({ lat: null, lng: null, fixAt: null });
  });

  it("enqueue failure → SMS fallback opens immediately", async () => {
    const spy = jest.spyOn(outbox, "enqueueIncident").mockRejectedValueOnce(new Error("SQLITE_FULL"));
    await triggerSos();
    await tick(10);
    expect(useIncident.getState().current?.fallback).toMatchObject({ reason: "ENQUEUE_FAILED", autoOpened: true });
    expect(SMS.sendSMSAsync).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("no server ack → never ACTIVE (countdown end is a no-op), and SMS fallback after smsFallbackAfterMs", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    try {
      api.create.mockRejectedValue(netErr);
      const { onCountdownElapsed } = jest.requireActual("./engine") as typeof import("./engine");
      void triggerSos();
      await jest.advanceTimersByTimeAsync(200);
      onCountdownElapsed();
      expect(useIncident.getState().current).toMatchObject({ phase: "QUEUED", serverAcked: false });
      await jest.advanceTimersByTimeAsync(5_000);
      expect(useIncident.getState().current?.phase).toBe("QUEUED");
      expect(useIncident.getState().current?.fallback?.reason).toBe("NO_ACK");
      expect(api.create.mock.calls.length).toBeGreaterThan(2); // retried on the schedule
    } finally {
      __testing.reset();
      jest.useRealTimers();
    }
  });
});

// ─── 2. cancelSos ───────────────────────────────────────────────────────────
describe("cancelSos", () => {
  it("unsent → dropped locally, zero network", async () => {
    mockUser.id = null; // flush can't send (no session) → row never handed to the network
    await triggerSos();
    await tick(10);
    const r = await cancelSos();
    expect(r.outcome).toBe("cancelled");
    expect(useIncident.getState().current?.phase).toBe("CANCELLED_LOCAL");
    expect(ensureMode).toHaveBeenCalledWith("OFF");
    expect(api.create).not.toHaveBeenCalled();
    expect(api.cancel).not.toHaveBeenCalled();
    expect(await queuedIds()).toEqual([]);
  });

  it("acked → cancel queued; a network failure is reported as pending, not cancelled; confirmed later", async () => {
    await triggerSos();
    await tick(10);
    expect(useIncident.getState().current?.serverAcked).toBe(true);
    api.cancel.mockRejectedValueOnce(netErr);
    const r = await cancelSos();
    expect(r.outcome).toBe("pending");
    expect(useIncident.getState().current?.phase).toBe("CANCEL_QUEUED");
    const id = useIncident.getState().current!.id;
    expect(await queuedIds()).toEqual([`cancel:${id}`]);

    await outbox.flush({ urgent: true });
    expect(useIncident.getState().current?.phase).toBe("CANCELLED");
    expect(ensureMode).toHaveBeenCalledWith("OFF");
  });

  it("cancel after activation reports 'late' (server answered RESOLVED)", async () => {
    api.create.mockImplementation(async (b: { id: string }) => dto(b.id, "ACTIVE"));
    api.cancel.mockResolvedValue({ status: "RESOLVED" });
    await triggerSos();
    await tick(10);
    expect((await cancelSos()).outcome).toBe("late");
  });

  it("cancel while the create is in flight and the server folds it → the cancel targets the server id", async () => {
    const create = deferred<IncidentDTO>();
    api.create.mockImplementation(() => create.promise);
    const inc = await triggerSos();
    await tick(5); // create is in flight (attempts = 1)
    const cancelling = cancelSos();
    await tick(5);
    expect(useIncident.getState().current?.phase).toBe("CANCEL_QUEUED");
    create.resolve(dto("server-id", "PENDING"));
    const r = await cancelling;
    await outbox.flush({ urgent: true });
    expect(api.cancel).toHaveBeenCalledWith("server-id");
    expect(api.cancel).not.toHaveBeenCalledWith(inc.id);
    expect(useIncident.getState().current).toMatchObject({ id: "server-id", phase: "CANCELLED" });
    expect(["pending", "cancelled"]).toContain(r.outcome);
  });
});

// ─── 3. Offline → SMS with fix + age ───────────────────────
describe("SMS fallback", () => {
  it("offline at trigger → composer opens automatically with the last fix and its age", async () => {
    useConnectivity.setState({ isConnected: false, isInternetReachable: false });
    useTracking.getState().setLastFix({ lat: 12.971599, lng: 77.594566, acc: 12, at: Date.now() - 4 * 60_000 });
    api.create.mockRejectedValue(netErr);
    await triggerSos();
    await tick(10);
    expect(useIncident.getState().current?.fallback?.reason).toBe("OFFLINE");
    expect(SMS.sendSMSAsync).toHaveBeenCalledTimes(1);
    const [phones, body] = m(SMS.sendSMSAsync).mock.calls[0];
    expect(phones).toEqual(["+919000000001", "+919000000002"]);
    expect(body).toContain("Priya needs help");
    expect(body).toContain("4 min ago");
    expect(body).toContain("12.97160,77.59457");
    expect(body).toContain("Battery 42%");
    // The stale fix was NOT sent as the incident location.
    expect(useIncident.getState().current?.phase).toBe("QUEUED");
  });

  it("opens only once per incident, and never after a cancel", async () => {
    useConnectivity.setState({ isConnected: false, isInternetReachable: false });
    api.create.mockRejectedValue(netErr);
    await triggerSos();
    await tick(10);
    const { requestSmsFallback, autoOpenSmsOnce } = jest.requireActual("./engine") as typeof import("./engine");
    requestSmsFallback("NO_ACK");
    await autoOpenSmsOnce();
    expect(SMS.sendSMSAsync).toHaveBeenCalledTimes(1);
    expect(useIncident.getState().current?.fallback?.reason).toBe("OFFLINE");
  });

  it("unhooks AppState listener on SOS cancel to prevent leaks and battery drain", async () => {
    mockUser.id = null; // row never handed to network so it drops locally
    const mockRemove = jest.fn();
    const spy = jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: mockRemove } as any);
    useConnectivity.setState({ isConnected: false, isInternetReachable: false });
    await triggerSos();
    await tick(10);
    expect(spy).toHaveBeenCalledWith("change", expect.any(Function));

    await cancelSos();
    expect(mockRemove).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("server rejects the incident (4xx) → fallback REJECTED", async () => {
    api.create.mockRejectedValue({ kind: "http", status: 400, code: "VALIDATION", retriable: false });
    await triggerSos();
    await tick(10);
    expect(useIncident.getState().current?.fallback?.reason).toBe("REJECTED");
  });

  it("zero linked guardians → fallback NO_GUARDIANS once the SOS is active", async () => {
    useGuardians.setState({ guardians: [{ id: "g2", name: "Ravi", phone: "+919000000002", linked: false, telegramLink: null, createdAt: "" }] });
    api.create.mockImplementation(async (b: { id: string }) => dto(b.id, "ACTIVE"));
    await triggerSos();
    await tick(10);
    expect(useIncident.getState().current?.fallback?.reason).toBe("NO_GUARDIANS");
  });

  it("NO_GUARDIANS on a delivered SOS never auto-opens the composer (offered in-app only)", async () => {
    useGuardians.setState({ guardians: [{ id: "g2", name: "Ravi", phone: "+919000000002", linked: false, telegramLink: null, createdAt: "" }] });
    api.create.mockImplementation(async (b: { id: string }) => dto(b.id, "ACTIVE"));
    await triggerSos();
    await tick(10);
    const { autoOpenSmsOnce } = jest.requireActual("./engine") as typeof import("./engine");
    await autoOpenSmsOnce();
    expect(useIncident.getState().current?.fallback).toMatchObject({ reason: "NO_GUARDIANS", autoOpened: false });
    expect(SMS.sendSMSAsync).not.toHaveBeenCalled();
  });

  it("an ongoing offline SOS keeps its SMS hook through a server ack; the composer opens once on return", async () => {
    const listeners: ((s: string) => void)[] = [];
    const mockRemove = jest.fn();
    const spy = jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation(((_: string, cb: (s: string) => void) => {
        listeners.push(cb);
        return { remove: mockRemove };
      }) as any);
    Object.defineProperty(AppState, "currentState", { value: "background", configurable: true, writable: true });
    useConnectivity.setState({ isConnected: false, isInternetReachable: false });
    api.create.mockRejectedValue(netErr);
    await triggerSos();
    await tick(10);
    expect(useIncident.getState().current?.fallback?.reason).toBe("OFFLINE");
    expect(SMS.sendSMSAsync).not.toHaveBeenCalled(); // backgrounded: nudged by notification instead

    // The server finally gets it (still open, not terminal).
    const id = useIncident.getState().current!.id;
    __testing.handleOutboxEvent({ type: "incident:acked", localId: id, incident: dto(id, "PENDING") });
    expect(useIncident.getState().current?.phase).toBe("PENDING");
    expect(mockRemove).not.toHaveBeenCalled();

    listeners.forEach((l) => l("active"));
    await tick(5);
    listeners.forEach((l) => l("active"));
    await tick(5);
    expect(SMS.sendSMSAsync).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe("persistence and notifications", () => {
  it("persist retries a locked write and stores the newest state", async () => {
    const real = kv.set.bind(kv);
    let fails = 2;
    const spy = jest.spyOn(kv, "set").mockImplementation(async (key, value) => {
      if (key === "incident.current" && fails > 0) {
        fails -= 1;
        throw new Error("database is locked");
      }
      return real(key, value);
    });
    const inc = await triggerSos();
    await tick(10); // acked → PENDING → persist (fails twice, then succeeds)
    await tick(400);
    await __testing.persisted();
    spy.mockRestore();
    expect(fails).toBe(0);
    expect(await kv.get<LocalIncident>("incident.current")).toMatchObject({ id: inc.id, phase: "PENDING", serverAcked: true });
  });

  it("the ongoing notification is re-synced on trigger and on every phase change", async () => {
    await triggerSos();
    expect(syncOngoingNotification).toHaveBeenCalled();
    const n = m(syncOngoingNotification).mock.calls.length;
    await tick(10); // acked → PENDING
    expect(useIncident.getState().current?.phase).toBe("PENDING");
    expect(m(syncOngoingNotification).mock.calls.length).toBeGreaterThan(n);
  });
});

// ─── 4. restore / refresh ────────────────────────────────────────────
describe("restoreSos / refreshIncident", () => {
  it("a recently-closed server incident does not overwrite a newer local QUEUED one", async () => {
    mockUser.id = null; // keep it unsent
    const inc = await triggerSos();
    await tick(10);
    api.current.mockResolvedValue(detail("previous-id", "RESOLVED"));
    await refreshIncident();
    expect(useIncident.getState().current).toMatchObject({ id: inc.id, phase: "QUEUED" });
  });

  it("an open server status never undoes a queued cancel (no countdown resurrection)", async () => {
    await triggerSos();
    await tick(10);
    const id = useIncident.getState().current!.id;
    api.cancel.mockRejectedValue(netErr);
    await cancelSos();
    api.current.mockResolvedValue(detail(id, "PENDING"));
    await refreshIncident();
    expect(useIncident.getState().current?.phase).toBe("CANCEL_QUEUED");
  });

  it("no SOS tracking for a closed server incident; an open one is adopted with SOS mode", async () => {
    api.current.mockResolvedValue(detail("old", "RESOLVED"));
    await restoreSos();
    expect(useIncident.getState().current).toBeNull();
    expect(ensureMode).not.toHaveBeenCalledWith("SOS");

    api.current.mockResolvedValue(detail("open-id", "ACKNOWLEDGED"));
    await refreshIncident();
    expect(useIncident.getState().current).toMatchObject({ id: "open-id", phase: "ACKNOWLEDGED" });
    expect(ensureMode).toHaveBeenCalledWith("SOS");
  });

  it("an out-of-order poll never moves the status backwards", async () => {
    api.create.mockImplementation(async (b: { id: string }) => dto(b.id, "EN_ROUTE"));
    await triggerSos();
    await tick(10);
    const id = useIncident.getState().current!.id;
    api.current.mockResolvedValue(detail(id, "ACTIVE"));
    await refreshIncident();
    expect(useIncident.getState().current?.phase).toBe("EN_ROUTE");
  });

  it("restore resumes an unsent SOS from kv and sends it", async () => {
    const saved: LocalIncident = {
      id: "kv-id",
      status: null,
      phase: "QUEUED",
      triggeredAt: new Date().toISOString(),
      graceUntil: null,
      localGraceUntil: Date.now() + 5000,
      serverAcked: false,
      events: [],
      notifications: [],
      smsOpened: false,
    };
    await outbox.enqueueIncident(
      { id: "kv-id", lat: null, lng: null, triggeredAt: saved.triggeredAt, trigger: "APP_BUTTON" },
      { kv: [{ key: "incident.current", value: saved }] },
    );
    await restoreSos();
    await tick(10);
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ id: "kv-id" }));
    expect(useIncident.getState().current).toMatchObject({ id: "kv-id", serverAcked: true });
  });
});

// ─── 5. Realtime contract ─────────────────────────────────────────
describe("realtime payloads", () => {
  const handlers: Record<string, (d: any) => void> = {};
  const fakeSocket = { on: (ev: string, fn: (d: any) => void) => ((handlers[ev] = fn), fakeSocket) } as any;
  attachHandlers(fakeSocket);

  const notif = (over: Partial<NotificationDTO> = {}): NotificationDTO => ({
    id: "n1",
    guardianId: "g1",
    guardianName: "Amma",
    channel: "TELEGRAM",
    status: "SENT",
    attempts: 1,
    sentAt: new Date().toISOString(),
    lastError: null,
    ...over,
  });

  it("notification:update (server shape) upserts the delivery list", async () => {
    api.create.mockImplementation(async (b: { id: string }) => dto(b.id, "ACTIVE"));
    await triggerSos();
    await tick(10);
    const id = useIncident.getState().current!.id;
    handlers["notification:update"]({ incidentId: id, notification: notif({ status: "FAILED", attempts: 1 }) });
    expect(useIncident.getState().current?.notifications).toEqual([expect.objectContaining({ id: "n1", status: "FAILED" })]);
    handlers["notification:update"]({ incidentId: id, notification: notif({ status: "SENT", attempts: 2 }) });
    expect(useIncident.getState().current?.notifications).toHaveLength(1);
    expect(useIncident.getState().current?.notifications[0]).toMatchObject({ status: "SENT", attempts: 2 });
    handlers["notification:update"]({ incidentId: "other", notification: notif({ id: "n9" }) });
    expect(useIncident.getState().current?.notifications).toHaveLength(1);
  });

  it("incident:update reads lastEvent (or the legacy event field) and dedupes events", async () => {
    api.create.mockImplementation(async (b: { id: string }) => dto(b.id, "ACTIVE"));
    await triggerSos();
    await tick(10);
    const id = useIncident.getState().current!.id;
    const ev = { id: 7, type: "ACKNOWLEDGED", actor: "RESPONDER:Asha", note: null, at: new Date().toISOString() };
    handlers["incident:update"]({ id, status: "ACKNOWLEDGED", lastEvent: ev });
    handlers["incident:update"]({ id, status: "ACKNOWLEDGED", event: ev });
    expect(useIncident.getState().current).toMatchObject({ phase: "ACKNOWLEDGED" });
    expect(useIncident.getState().current?.events).toHaveLength(1);
    handlers["incident:update"]({ id, status: "ACTIVE", lastEvent: { ...ev, id: 8, type: "NOTIFIED" } });
    expect(useIncident.getState().current?.phase).toBe("ACKNOWLEDGED"); // no regression
  });

  it("a NO_GUARDIAN_REACHABLE event triggers the SMS fallback", async () => {
    api.create.mockImplementation(async (b: { id: string }) => dto(b.id, "ACTIVE"));
    await triggerSos();
    await tick(10);
    const id = useIncident.getState().current!.id;
    handlers["incident:update"]({
      id,
      status: "ACTIVE",
      lastEvent: { id: 9, type: "NO_GUARDIAN_REACHABLE", actor: "SYSTEM", note: null, at: new Date().toISOString() },
    });
    expect(useIncident.getState().current?.fallback?.reason).toBe("NO_GUARDIANS");
  });
});

// ─── 6. Countdown skew ───────────────────────────────────────────────
describe("countdownEndsAt", () => {
  it("uses the server graceUntil corrected by the measured skew", () => {
    const graceUntil = "2026-10-07T18:00:05.000Z";
    __setSkewForTests(10_000); // server clock 10 s ahead of the phone
    expect(countdownEndsAt({ graceUntil, localGraceUntil: 1, triggeredAt: "" })).toBe(Date.parse(graceUntil) - 10_000);
    __setSkewForTests(-3_000);
    expect(countdownEndsAt({ graceUntil, localGraceUntil: 1, triggeredAt: "" })).toBe(Date.parse(graceUntil) + 3_000);
  });

  it("falls back to the local estimate before the ack", () => {
    expect(countdownEndsAt({ graceUntil: null, localGraceUntil: 1234, triggeredAt: "" })).toBe(1234);
  });
});

// ─── 7. 401 during an open SOS ───────────────────────────────────────
describe("401 during an open SOS", () => {
  it("outbox AUTH block → SMS fallback (not just 'blocked')", async () => {
    api.create.mockRejectedValue({ kind: "http", status: 401, code: "TOKEN_EXPIRED", retriable: false });
    await triggerSos();
    await tick(10);
    expect(useIncident.getState().current?.fallback?.reason).toBe("AUTH");
    expect(SMS.sendSMSAsync).toHaveBeenCalledTimes(1);
    expect(await kv.get("outbox.blocked")).toBe("AUTH");
  });

  it("expireSession during an SOS is deferred: the user stays signed in on the SOS screen", async () => {
    await triggerSos();
    await tick(10);
    await expireSession();
    expect(useSession.getState().status).toBe("signedIn");
    expect(useIncident.getState().current?.fallback?.reason).toBe("AUTH");
    expect(useTracking.getState().uploadBlocked).toBe("AUTH");
  });

  it("without an open SOS, expireSession signs out as before", async () => {
    await expireSession();
    expect(useSession.getState().status).toBe("signedOut");
    expect(useSession.getState().signedOutReason).toBe("expired");
  });
});
