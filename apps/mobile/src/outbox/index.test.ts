// Public outbox API wiring (index.ts) + triggers, with api/session/db mocked.
import type { AppStateStatus } from "react-native";
import { openTestDb, type TestDb } from "../db/testing/nodeSqlite";
import { useConnectivity } from "../store/connectivity";
import { useTracking } from "../store/tracking";
import { createTriggers } from "./triggers";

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
jest.mock("../auth/session", () => ({ getUserId: jest.fn(async () => mockUser.id) }));
jest.mock("../api/locations", () => ({
  postLocations: jest.fn(async (pts: { id: string }[]) => ({ accepted: pts.map((p) => p.id), mode: "SOS", incidentStatus: "PENDING" })),
}));
jest.mock("../api/incidents", () => ({
  createIncident: jest.fn(async (b: { id: string }) => ({ id: b.id, status: "PENDING" })),
  cancelIncident: jest.fn(async () => ({ status: "CANCELLED" })),
}));
jest.mock("../api/shares", () => ({ endShare: jest.fn(async () => undefined) }));

// eslint-disable-next-line import/first
import * as outbox from "./index";
// eslint-disable-next-line import/first
import { kv } from "../db/kv";
// eslint-disable-next-line import/first
import { migrate } from "../db/sqlite";

beforeAll(() => {
  for (const m of ["log", "warn", "error"] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
});
beforeEach(async () => {
  mockDb.current = openTestDb();
  await migrate(mockDb.current);
  mockUser.id = "u1";
});
afterEach(() => mockDb.current!.close());

const pt = (id: string) => ({ id, lat: 1.5, lng: 2.5, recordedAt: new Date().toISOString() });

describe("outbox public API", () => {
  it("enqueue → count → flush → empty, and syncs the tracking store", async () => {
    await outbox.enqueueIncident(
      { id: "i1", lat: null, lng: null, triggeredAt: new Date().toISOString(), trigger: "APP_BUTTON" },
      { kv: [{ key: "incident.current", value: { id: "i1", phase: "QUEUED" } }] },
    );
    await outbox.enqueueCancel("i1");
    await outbox.enqueueShareEnd("s1");
    await outbox.enqueuePoints([pt("p1"), pt("p2")], "SOS");
    expect(await outbox.count()).toEqual({ points: 2, incidents: 1, cancels: 1, shareEnds: 1 });
    expect(await kv.get("incident.current")).toEqual({ id: "i1", phase: "QUEUED" });

    const events: string[] = [];
    const off = outbox.onOutboxEvent((e) => events.push(e.type));
    const r = await outbox.flush({ urgent: true });
    off();
    expect(r).toMatchObject({ sent: 5, remaining: 0, mode: "SOS", incidentStatus: "PENDING" });
    expect(events).toEqual(["incident:acked", "cancel:acked", "share_end:acked", "points:acked"]);
    expect(useTracking.getState().outboxCount).toBe(0);
    expect(useTracking.getState().lastUploadOkAt).not.toBeNull();
  });

  it("rows queued while signed out keep the last known owner, else are adopted on next flush", async () => {
    mockUser.id = null;
    await kv.set("session.userId", "u1");
    await outbox.enqueuePoints([pt("a")], "SOS");
    await kv.del("session.userId");
    await outbox.enqueuePoints([pt("b")], "SOS");
    const owners = await mockDb.current!.getAllAsync<{ id: string; user_id: string }>("SELECT id, user_id FROM outbox ORDER BY id");
    expect(owners).toEqual([
      { id: "a", user_id: "u1" },
      { id: "b", user_id: "" },
    ]);
    mockUser.id = "u1";
    expect((await outbox.flush()).sent).toBe(2);
  });

  it("resetForUser: same user unblocks; different user purges", async () => {
    await kv.set("session.userId", "u1");
    await kv.set("outbox.blocked", "AUTH");
    await outbox.enqueuePoints([pt("a")], "SHARING");
    await outbox.resetForUser("u1");
    expect(await kv.get("outbox.blocked")).toBeNull();
    expect((await outbox.count()).points).toBe(1);

    await outbox.resetForUser("u2");
    expect((await outbox.count()).points).toBe(0);
    expect(await kv.get("session.userId")).toBe("u2");
  });

  it("dropIfUnsent removes a never-sent incident", async () => {
    await outbox.enqueueIncident({ id: "i9", lat: null, lng: null, triggeredAt: new Date().toISOString(), trigger: "APP_BUTTON" });
    expect(await outbox.dropIfUnsent("i9")).toBe(true);
    expect((await outbox.count()).incidents).toBe(0);
  });
});

describe("triggers", () => {
  function harness(initial: AppStateStatus = "active") {
    let netCb: ((s: { isConnected: boolean | null; isInternetReachable: boolean | null }) => void) | null = null;
    let appCb: ((s: AppStateStatus) => void) | null = null;
    const deps = {
      flush: jest.fn(async () => ({ sent: 0, remaining: 0 })),
      count: jest.fn(async () => ({ points: 1, incidents: 0, cancels: 0, shareEnds: 0 })),
      resetBackoff: jest.fn(async () => undefined),
      intervalMs: 15_000,
      netInfo: {
        addEventListener: jest.fn((cb: typeof netCb) => {
          netCb = cb;
          return () => undefined;
        }),
        fetch: jest.fn(() => new Promise(() => undefined)),
      },
      appState: {
        currentState: initial,
        addEventListener: jest.fn((_t: string, cb: typeof appCb) => {
          appCb = cb;
          return { remove: jest.fn() };
        }),
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const t = createTriggers(deps as any);
    return { t, deps, net: (s: Parameters<NonNullable<typeof netCb>>[0]) => netCb!(s), app: (s: AppStateStatus) => appCb!(s) };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("offline → online resets backoff and flushes; also writes the connectivity store", async () => {
    const { t, deps, net } = harness();
    t.start();
    net({ isConnected: false, isInternetReachable: false });
    expect(useConnectivity.getState().isInternetReachable).toBe(false);
    expect(deps.flush).not.toHaveBeenCalled();
    net({ isConnected: true, isInternetReachable: true });
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.resetBackoff).toHaveBeenCalledTimes(1);
    expect(deps.flush).toHaveBeenCalledTimes(1);
    net({ isConnected: true, isInternetReachable: true }); // no transition → no flush
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.flush).toHaveBeenCalledTimes(1);
    t.stop();
  });

  it("AppState active flushes; 15 s interval runs only in foreground while the queue is non-empty", async () => {
    const { t, deps, app } = harness("background");
    t.start();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(deps.flush).not.toHaveBeenCalled();
    app("active");
    expect(deps.flush).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(15_000);
    expect(deps.flush).toHaveBeenCalledTimes(2);
    deps.count.mockResolvedValue({ points: 0, incidents: 0, cancels: 0, shareEnds: 0 });
    await jest.advanceTimersByTimeAsync(15_000);
    expect(deps.flush).toHaveBeenCalledTimes(2);
    app("background");
    deps.count.mockResolvedValue({ points: 3, incidents: 0, cancels: 0, shareEnds: 0 });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(deps.flush).toHaveBeenCalledTimes(2);
    t.stop();
  });
});
