// Flush against a REAL SQLite repo (node:sqlite) and a fake transport.
import type { IncidentDTO, IncidentIn, LocationPointIn } from "../api/types";
import { createKv, type Kv, type OutboxBackoff } from "../db/kv";
import { migrate } from "../db/sqlite";
import { openTestDb, type TestDb } from "../db/testing/nodeSqlite";
import { createFlusher, type OutboxEvent, type OutboxTransport } from "./flush";
import { cancelRowId, PRIORITY, shareEndRowId } from "./policy";
import { createSqliteRepo, type NewOutboxRow, type OutboxRepo } from "./repo";

jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));

const T0 = 1_800_000_000_000;

const httpErr = (status: number, extra: Record<string, unknown> = {}) => ({
  kind: "http" as const,
  status,
  retriable: status >= 500 || status === 429,
  message: `http ${status}`,
  ...extra,
});
const netErr = () => ({ kind: "network" as const, retriable: true, message: "offline" });

function incidentDto(id: string, status: IncidentDTO["status"] = "PENDING"): IncidentDTO {
  return {
    id,
    status,
    trigger: "APP_BUTTON",
    triggeredAt: new Date(T0).toISOString(),
    graceUntil: new Date(T0 + 5000).toISOString(),
    activatedAt: null,
    acknowledgedAt: null,
    resolvedAt: null,
    responderName: null,
    outcome: null,
  };
}

interface Harness {
  db: TestDb;
  repo: OutboxRepo;
  kv: Kv;
  clock: { t: number };
  calls: string[];
  events: OutboxEvent[];
  transport: jest.Mocked<OutboxTransport>;
  flusher: ReturnType<typeof createFlusher>;
  user: { id: string | null };
}

async function setup(): Promise<Harness> {
  const db = openTestDb();
  await migrate(db);
  const clock = { t: T0 };
  const repo = createSqliteRepo(async () => db, { now: () => clock.t });
  const kv = createKv(async () => db);
  const calls: string[] = [];
  const events: OutboxEvent[] = [];
  const user = { id: "u1" as string | null };
  const transport: jest.Mocked<OutboxTransport> = {
    postLocations: jest.fn(async (points: LocationPointIn[]) => {
      calls.push(`points:${points.map((p) => p.id).join(",")}`);
      return { accepted: points.map((p) => p.id), mode: "SHARING" as const, incidentStatus: null };
    }),
    createIncident: jest.fn(async (b: IncidentIn) => {
      calls.push(`incident:${b.id}`);
      return incidentDto(b.id);
    }),
    cancelIncident: jest.fn(async (id: string) => {
      calls.push(`cancel:${id}`);
      return { status: "CANCELLED" as const };
    }),
    endShare: jest.fn(async (id: string) => {
      calls.push(`share_end:${id}`);
    }),
  };
  const flusher = createFlusher({
    repo,
    kv,
    transport,
    getUserId: async () => user.id,
    now: () => clock.t,
    rand: () => 0.5,
    onEvent: (e) => events.push(e),
  });
  return { db, repo, kv, clock, calls, events, transport, flusher, user };
}

const point = (id: string, at: number, mode: "SHARING" | "SOS" = "SHARING", userId = "u1"): NewOutboxRow => ({
  id,
  kind: "point",
  priority: PRIORITY.point,
  userId,
  mode,
  body: JSON.stringify({ id, lat: 12.97, lng: 77.59, recordedAt: new Date(at).toISOString() }),
  recordedAt: at,
});
const incident = (id: string, at = T0): NewOutboxRow => ({
  id,
  kind: "incident",
  priority: PRIORITY.incident,
  userId: "u1",
  mode: null,
  body: JSON.stringify({ id, lat: null, lng: null, triggeredAt: new Date(at).toISOString(), trigger: "APP_BUTTON" }),
  recordedAt: at,
});
const cancel = (incidentId: string, at = T0): NewOutboxRow => ({
  id: cancelRowId(incidentId),
  kind: "cancel",
  priority: PRIORITY.cancel,
  userId: "u1",
  mode: null,
  body: JSON.stringify({ incidentId }),
  recordedAt: at,
});
const shareEnd = (shareId: string, at = T0): NewOutboxRow => ({
  id: shareEndRowId(shareId),
  kind: "share_end",
  priority: PRIORITY.share_end,
  userId: "u1",
  mode: null,
  body: JSON.stringify({ shareId }),
  recordedAt: at,
});

const ids = async (h: Harness) =>
  (await h.db.getAllAsync<{ id: string }>("SELECT id FROM outbox ORDER BY id")).map((r) => r.id);

let h: Harness;
beforeAll(() => {
  for (const m of ["log", "warn", "error"] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
});
beforeEach(async () => {
  h = await setup();
});
afterEach(() => h.db.close());

describe("flush: ordering and success", () => {
  it("sends incident → cancel → share_end → points (oldest first) and empties the queue", async () => {
    await h.repo.insert([point("p2", T0 - 1000), point("p1", T0 - 2000), shareEnd("s1"), cancel("i1"), incident("i1")]);
    const r = await h.flusher.flush();
    expect(h.calls).toEqual(["incident:i1", "cancel:i1", "share_end:s1", "points:p1,p2"]);
    expect(r).toMatchObject({ sent: 5, remaining: 0, mode: "SHARING", incidentStatus: null });
    expect(r.error).toBeUndefined();
    expect(await ids(h)).toEqual([]);
    expect(await h.kv.get("upload.lastOkAt")).toBe(T0);
    expect(h.events.map((e) => e.type)).toEqual(["incident:acked", "cancel:acked", "share_end:acked", "points:acked"]);
  });

  it("sends points in batches of 50", async () => {
    await h.repo.insert(Array.from({ length: 120 }, (_, i) => point(`p${String(i).padStart(3, "0")}`, T0 - 200_000 + i)));
    const r = await h.flusher.flush();
    expect(h.transport.postLocations).toHaveBeenCalledTimes(3);
    expect(h.transport.postLocations.mock.calls.map((c) => c[0].length)).toEqual([50, 50, 20]);
    expect(r.sent).toBe(120);
  });

  it("deletes only the accepted ids and does not spin on the rest", async () => {
    h.transport.postLocations.mockImplementation(async (pts) => ({
      accepted: pts.filter((p) => p.id !== "p2").map((p) => p.id),
      mode: "SOS",
      incidentStatus: "ACTIVE",
    }));
    await h.repo.insert([point("p1", T0 - 3000), point("p2", T0 - 2000), point("p3", T0 - 1000)]);
    const r = await h.flusher.flush();
    expect(h.transport.postLocations).toHaveBeenCalledTimes(1);
    expect(await ids(h)).toEqual(["p2"]);
    expect(r).toMatchObject({ sent: 2, remaining: 1, mode: "SOS", incidentStatus: "ACTIVE" });
    const row = await h.db.getFirstAsync<{ attempts: number; last_error: string }>(
      "SELECT attempts, last_error FROM outbox WHERE id = 'p2'",
    );
    expect(row).toEqual({ attempts: 1, last_error: "not_accepted" });
  });

  it("returns the server incident status from an incident ack", async () => {
    h.transport.createIncident.mockResolvedValueOnce(incidentDto("server-id", "ACTIVE"));
    await h.repo.insert([incident("local-id")]);
    const r = await h.flusher.flush({ urgent: true });
    expect(r.incidentStatus).toBe("ACTIVE");
    expect(h.events[0]).toMatchObject({ type: "incident:acked", localId: "local-id", incident: { id: "server-id" } });
    expect(await ids(h)).toEqual([]);
  });

  it("only sends the current user's rows and adopts rows queued while signed out", async () => {
    await h.repo.insert([point("mine", T0 - 10), point("other", T0 - 20, "SHARING", "u2"), point("orphan", T0 - 30, "SOS", "")]);
    await h.flusher.flush();
    expect(h.calls).toEqual(["points:orphan,mine"]);
    expect(await ids(h)).toEqual(["other"]);
  });

  it("drops points past the 48 h TTL before sending", async () => {
    await h.repo.insert([point("old", T0 - 49 * 3_600_000), point("fresh", T0 - 1000)]);
    await h.flusher.flush();
    expect(h.calls).toEqual(["points:fresh"]);
  });

  it("does nothing without a session", async () => {
    h.user.id = null;
    await h.repo.insert([point("p1", T0)]);
    const r = await h.flusher.flush();
    expect(r).toEqual({ sent: 0, remaining: 1, error: "NO_SESSION" });
    expect(h.calls).toEqual([]);
  });
});

describe("flush: failures", () => {
  it("400 on a point batch bisects and drops only the poison row", async () => {
    h.transport.postLocations.mockImplementation(async (pts) => {
      h.calls.push(`points:${pts.map((p) => p.id).join(",")}`);
      if (pts.some((p) => p.id === "bad")) throw httpErr(400, { code: "VALIDATION" });
      return { accepted: pts.map((p) => p.id), mode: "SHARING", incidentStatus: null };
    });
    await h.repo.insert([point("a", T0 - 5), point("b", T0 - 4), point("bad", T0 - 3), point("c", T0 - 2), point("d", T0 - 1)]);
    const r = await h.flusher.flush();
    expect(await ids(h)).toEqual([]);
    expect(r).toMatchObject({ sent: 4, remaining: 0 });
    expect(r.error).toBeUndefined();
    expect(h.calls).toEqual(["points:a,b,bad,c,d", "points:a,b,bad", "points:a,b", "points:bad", "points:c,d"]);
  });

  it("a network error during bisection stops without deleting anything else", async () => {
    let n = 0;
    h.transport.postLocations.mockImplementation(async () => {
      n += 1;
      if (n === 1) throw httpErr(400);
      throw netErr();
    });
    await h.repo.insert([point("a", T0 - 2), point("b", T0 - 1)]);
    const r = await h.flusher.flush();
    expect(await ids(h)).toEqual(["a", "b"]);
    expect(r.error).toBe("network");
  });

  it("403 on points is not treated as poison: rows kept, backoff scheduled", async () => {
    h.transport.postLocations.mockRejectedValue(httpErr(403));
    await h.repo.insert([point("a", T0 - 2), point("b", T0 - 1)]);
    const r = await h.flusher.flush();
    expect(await ids(h)).toEqual(["a", "b"]);
    expect(r.error).toBe("http:403");
    expect(await h.kv.get<OutboxBackoff>("outbox.backoff")).toEqual({ attempt: 1, nextAt: T0 + 1000 });
  });

  it("401 blocks the outbox, keeps rows and stops sending until unblocked", async () => {
    h.transport.postLocations.mockRejectedValue(httpErr(401));
    await h.repo.insert([point("a", T0 - 2)]);
    const r = await h.flusher.flush();
    expect(r).toMatchObject({ sent: 0, remaining: 1, blocked: "AUTH" });
    expect(await h.kv.get("outbox.blocked")).toBe("AUTH");
    expect(h.events).toContainEqual({ type: "blocked", reason: "AUTH" });

    h.transport.postLocations.mockClear();
    const r2 = await h.flusher.flush({ urgent: true });
    expect(r2).toEqual({ sent: 0, remaining: 1, blocked: "AUTH" });
    expect(h.transport.postLocations).not.toHaveBeenCalled();

    await h.kv.del("outbox.blocked");
    h.transport.postLocations.mockResolvedValue({ accepted: ["a"], mode: "OFF", incidentStatus: null });
    expect((await h.flusher.flush()).sent).toBe(1);
  });

  it("5xx schedules backoff; a non-urgent flush inside the window does not send; urgent ignores it", async () => {
    h.transport.postLocations.mockRejectedValueOnce(httpErr(503));
    await h.repo.insert([point("a", T0 - 2)]);
    const r = await h.flusher.flush();
    expect(r).toMatchObject({ sent: 0, remaining: 1, error: "http:503" });
    expect(await h.kv.get<OutboxBackoff>("outbox.backoff")).toEqual({ attempt: 1, nextAt: T0 + 1000 });
    expect(await h.kv.get("upload.lastError")).toEqual({ at: T0, message: "http:503" });

    h.clock.t = T0 + 500;
    const r2 = await h.flusher.flush();
    expect(r2).toEqual({ sent: 0, remaining: 1, error: "BACKOFF" });
    expect(h.transport.postLocations).toHaveBeenCalledTimes(1);

    const r3 = await h.flusher.flush({ urgent: true });
    expect(r3.sent).toBe(1);
    expect(await h.kv.get("outbox.backoff")).toBeNull(); // success resets
    expect(await h.kv.get("upload.lastError")).toBeNull();
  });

  it("consecutive failures grow the backoff and cap at 60 s (10 s when an SOS row is queued)", async () => {
    h.transport.postLocations.mockRejectedValue(netErr());
    await h.repo.insert([point("a", T0 - 2)]);
    await h.kv.set("outbox.backoff", { attempt: 3, nextAt: 0 });
    await h.flusher.flush();
    expect(await h.kv.get<OutboxBackoff>("outbox.backoff")).toEqual({ attempt: 4, nextAt: T0 + 8000 });

    await h.kv.set("outbox.backoff", { attempt: 12, nextAt: 0 });
    await h.flusher.flush();
    expect(await h.kv.get<OutboxBackoff>("outbox.backoff")).toEqual({ attempt: 13, nextAt: T0 + 60_000 });

    h.transport.createIncident.mockRejectedValue(netErr());
    await h.repo.insert([incident("i1")]);
    await h.kv.set("outbox.backoff", { attempt: 12, nextAt: 0 });
    await h.flusher.flush();
    expect(await h.kv.get<OutboxBackoff>("outbox.backoff")).toEqual({ attempt: 13, nextAt: T0 + 10_000 });
  });

  it("SOS mode alone also uses the 10 s cap", async () => {
    h.transport.postLocations.mockRejectedValue(netErr());
    await h.repo.insert([point("a", T0 - 2, "SOS")]);
    await h.kv.set("tracking.mode", "SOS");
    await h.kv.set("outbox.backoff", { attempt: 12, nextAt: 0 });
    await h.flusher.flush();
    expect((await h.kv.get<OutboxBackoff>("outbox.backoff"))!.nextAt).toBe(T0 + 10_000);
  });

  it("429 honours Retry-After", async () => {
    h.transport.postLocations.mockRejectedValue(httpErr(429, { retryAfterMs: 7000 }));
    await h.repo.insert([point("a", T0 - 2)]);
    await h.flusher.flush();
    expect(await h.kv.get<OutboxBackoff>("outbox.backoff")).toEqual({ attempt: 1, nextAt: T0 + 7000 });
  });

  it("an unsent incident blocks its cancel; a failed incident send keeps both rows", async () => {
    h.transport.createIncident.mockRejectedValue({ kind: "timeout", retriable: true, message: "slow" });
    await h.repo.insert([incident("i1"), cancel("i1"), point("p", T0 - 1)]);
    const r = await h.flusher.flush({ urgent: true });
    expect(h.transport.cancelIncident).not.toHaveBeenCalled();
    expect(h.transport.postLocations).not.toHaveBeenCalled();
    expect(r.error).toBe("timeout");
    expect(await ids(h)).toEqual(["cancel:i1", "i1", "p"]);
    const attempts = await h.db.getFirstAsync<{ attempts: number }>("SELECT attempts FROM outbox WHERE id = 'i1'");
    expect(attempts!.attempts).toBe(1);
  });

  it("a 4xx-rejected incident is never deleted; it is skipped for this run so points still flow", async () => {
    h.transport.createIncident.mockRejectedValue(httpErr(400, { code: "VALIDATION" }));
    await h.repo.insert([incident("i1"), cancel("i1"), point("p", T0 - 1)]);
    const r = await h.flusher.flush();
    expect(await ids(h)).toEqual(["cancel:i1", "i1"]);
    expect(h.transport.cancelIncident).not.toHaveBeenCalled();
    expect(r.sent).toBe(1);
    expect(h.events).toContainEqual({ type: "incident:rejected", localId: "i1", status: 400, code: "VALIDATION" });
  });

  it("cancel 409 (already terminal) counts as done", async () => {
    h.transport.cancelIncident.mockRejectedValue(httpErr(409, { code: "INVALID_TRANSITION" }));
    await h.repo.insert([cancel("i1")]);
    const r = await h.flusher.flush();
    expect(await ids(h)).toEqual([]);
    expect(r.sent).toBe(1);
    expect(h.events).toContainEqual({ type: "cancel:acked", incidentId: "i1", status: null });
  });

  it("share_end 404 counts as done", async () => {
    h.transport.endShare.mockRejectedValue(httpErr(404));
    await h.repo.insert([shareEnd("s1")]);
    await h.flusher.flush();
    expect(await ids(h)).toEqual([]);
  });

  it("a non-ApiError throw is treated as transient (rows kept)", async () => {
    h.transport.postLocations.mockRejectedValue(new Error("boom"));
    await h.repo.insert([point("a", T0)]);
    const r = await h.flusher.flush();
    expect(r.error).toBe("unknown");
    expect(await ids(h)).toEqual(["a"]);
  });
});

describe("flush: concurrency, budget, local cancel", () => {
  it("is single-flight: concurrent callers share one run", async () => {
    let release!: () => void;
    h.transport.postLocations.mockImplementation(
      (pts) =>
        new Promise((res) => {
          release = () => res({ accepted: pts.map((p) => p.id), mode: "OFF", incidentStatus: null });
        }),
    );
    await h.repo.insert([point("a", T0)]);
    const p1 = h.flusher.flush();
    const p2 = h.flusher.flush();
    await new Promise((r) => setTimeout(r, 10));
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(h.transport.postLocations).toHaveBeenCalledTimes(1);
  });

  it("an urgent caller during a non-urgent run gets its own run afterwards", async () => {
    await h.repo.insert([point("a", T0)]);
    await h.kv.set("outbox.backoff", { attempt: 2, nextAt: T0 + 60_000 });
    const normal = h.flusher.flush();
    const urgent = h.flusher.flush({ urgent: true });
    expect((await normal).error).toBe("BACKOFF");
    expect((await urgent).sent).toBe(1);
  });

  it("stops starting requests once the time budget is spent", async () => {
    h.transport.postLocations.mockImplementation(async (pts) => {
      h.clock.t += 6000;
      return { accepted: pts.map((p) => p.id), mode: "OFF", incidentStatus: null };
    });
    await h.repo.insert(Array.from({ length: 150 }, (_, i) => point(`p${String(i).padStart(3, "0")}`, T0 - 1000 + i)));
    const r = await h.flusher.flush({ budgetMs: 10_000 });
    expect(h.transport.postLocations).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ sent: 100, remaining: 50 });
  });

  it("an incident dropped locally (attempts 0) is never sent; one already attempted can't be dropped", async () => {
    await h.repo.insert([incident("i1")]);
    expect(await h.repo.deleteIfUnsent("i1")).toBe(true);
    await h.flusher.flush({ urgent: true });
    expect(h.transport.createIncident).not.toHaveBeenCalled();

    h.transport.createIncident.mockRejectedValueOnce(netErr());
    await h.repo.insert([incident("i2")]);
    await h.flusher.flush({ urgent: true });
    expect(await h.repo.deleteIfUnsent("i2")).toBe(false);
    expect(await ids(h)).toEqual(["i2"]);
  });
});

describe("flush: statements per wake", () => {
  it("runs orphan adoption and the TTL sweep at most once a minute, unless an orphan was queued", async () => {
    const adopt = jest.spyOn(h.repo, "adoptOrphans");
    const sweep = jest.spyOn(h.repo, "deleteExpiredPoints");
    await h.repo.insert([point("p1", T0 - 1000)]);
    await h.flusher.flush();
    await h.repo.insert([point("p2", T0 - 500)]);
    h.clock.t = T0 + 3_000;
    await h.flusher.flush();
    expect(adopt).toHaveBeenCalledTimes(1);
    expect(sweep).toHaveBeenCalledTimes(1);

    await h.repo.insert([point("orphan", T0 + 3_500, "SOS", "")]);
    h.flusher.noteOrphans();
    h.clock.t = T0 + 6_000;
    const r = await h.flusher.flush();
    expect(adopt).toHaveBeenCalledTimes(2);
    expect(r.sent).toBe(1);

    h.clock.t = T0 + 70_000;
    await h.flusher.flush();
    expect(sweep).toHaveBeenCalledTimes(3);
  });

  it("a clean success does not issue DELETEs for kv keys that are not there", async () => {
    await h.repo.insert([point("p1", T0 - 1000)]);
    const del = jest.spyOn(h.kv, "del");
    await h.flusher.flush();
    expect(del).not.toHaveBeenCalled();
  });

  it("uses the caller's mode for the backoff cap instead of reading kv", async () => {
    h.transport.postLocations.mockRejectedValueOnce(netErr());
    await h.kv.set("outbox.backoff", { attempt: 12, nextAt: 0 });
    await h.repo.insert([point("p1", T0 - 1000, "SHARING")]);
    const get = jest.spyOn(h.kv, "get");
    await h.flusher.flush({ mode: "SOS" });
    expect(get).not.toHaveBeenCalledWith("tracking.mode");
    expect((await h.kv.get<OutboxBackoff>("outbox.backoff"))!.nextAt).toBe(T0 + 10_000);
  });
});
