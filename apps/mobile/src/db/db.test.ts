// db/* against real SQLite (node:sqlite) via the test adapter.
import { openDatabaseAsync } from "expo-sqlite";
import { createSqliteRepo, type NewOutboxRow } from "../outbox/repo";
import { PRIORITY } from "../outbox/policy";
import { useIncident } from "../store/incident";
import { useTracking } from "../store/tracking";
import { hydrateFromKv } from "./hydrate";
import { createKv } from "./kv";
import { SCHEMA_VERSION } from "./schema";
import { serializeDb } from "./serial";
import { __resetDbForTests, getDb, migrate } from "./sqlite";
import { openExpoLikeTestDb, openTestDb, type TestDb } from "./testing/nodeSqlite";

jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));

beforeAll(() => {
  for (const m of ["log", "warn", "error"] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
});

let db: TestDb;
beforeEach(async () => {
  db = openTestDb();
});
afterEach(() => db.close());

const NOW = 1_800_000_000_000;
const point = (id: string, at: number, mode: "SHARING" | "SOS"): NewOutboxRow => ({
  id,
  kind: "point",
  priority: PRIORITY.point,
  userId: "u1",
  mode,
  body: "{}",
  recordedAt: at,
});
const incident = (id: string): NewOutboxRow => ({
  id,
  kind: "incident",
  priority: PRIORITY.incident,
  userId: "u1",
  mode: null,
  body: "{}",
  recordedAt: NOW - 99 * 3_600_000,
});

describe("sqlite", () => {
  it("getDb opens once, sets pragmas and migrates to the latest user_version", async () => {
    (openDatabaseAsync as jest.Mock).mockResolvedValue(db);
    __resetDbForTests();
    const [a, b] = await Promise.all([getDb(), getDb()]);
    expect(a).toBe(b);
    expect(openDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(openDatabaseAsync).toHaveBeenCalledWith("safetrack.db");
    expect(await db.getFirstAsync("PRAGMA user_version")).toEqual({ user_version: SCHEMA_VERSION });
    const tables = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
    expect(tables.map((t) => t.name)).toEqual(["kv", "outbox"]);
    expect(await migrate(db)).toBe(SCHEMA_VERSION); // idempotent
  });

  it("a failed open is retried on the next call", async () => {
    (openDatabaseAsync as jest.Mock).mockRejectedValueOnce(new Error("disk")).mockResolvedValueOnce(db);
    __resetDbForTests();
    await expect(getDb()).rejects.toThrow("disk");
    const opened = await getDb();
    expect(await opened.getFirstAsync("PRAGMA user_version")).toEqual({ user_version: SCHEMA_VERSION });
  });

  it("rejects unknown outbox kinds", async () => {
    await migrate(db);
    await expect(
      db.runAsync("INSERT INTO outbox (id, kind, priority, user_id, body, recorded_at, created_at) VALUES ('x','bogus',0,'u','{}',0,0)"),
    ).rejects.toThrow();
  });
});

describe("kv", () => {
  it("round-trips JSON, deletes, and treats null as delete", async () => {
    await migrate(db);
    const kv = createKv(async () => db);
    expect(await kv.get("fix.last")).toBeNull();
    await kv.set("fix.last", { lat: 1, lng: 2, acc: 5, at: 3 });
    expect(await kv.get("fix.last")).toEqual({ lat: 1, lng: 2, acc: 5, at: 3 });
    await kv.set("tracking.mode", "SOS");
    expect(await kv.get("tracking.mode")).toBe("SOS");
    await kv.set("tracking.mode", "OFF");
    expect(await kv.get("tracking.mode")).toBe("OFF");
    await kv.del("tracking.mode");
    expect(await kv.get("tracking.mode")).toBeNull();
    await kv.set("upload.lastOkAt", 5);
    await kv.set("upload.lastOkAt", null);
    expect(await kv.get("upload.lastOkAt")).toBeNull();
  });

  it("drops a corrupt value instead of throwing", async () => {
    await migrate(db);
    await db.runAsync("INSERT INTO kv (key, value, updated_at) VALUES ('fix.last', '{nope', 0)");
    const kv = createKv(async () => db);
    expect(await kv.get("fix.last")).toBeNull();
    expect(await db.getFirstAsync("SELECT * FROM kv")).toBeNull();
  });

  it("getMany reads several keys in one statement and omits missing ones", async () => {
    await migrate(db);
    const kv = createKv(async () => db);
    await kv.set("outbox.blocked", "AUTH");
    await kv.set("outbox.backoff", { attempt: 1, nextAt: 9 });
    const spy = jest.spyOn(db, "getAllAsync");
    const got = await kv.getMany!(["outbox.blocked", "outbox.backoff", "upload.lastError"]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(got).toEqual({ "outbox.blocked": "AUTH", "outbox.backoff": { attempt: 1, nextAt: 9 } });
  });
});

describe("outbox repo", () => {
  beforeEach(async () => {
    await migrate(db);
  });

  it("inserts in one transaction, dedupes by id, and counts per kind", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    const before = db.transactions;
    await repo.insert([point("p1", NOW, "SHARING"), point("p1", NOW, "SHARING"), incident("i1")]);
    await repo.insert([point("p1", NOW, "SOS")]);
    expect(db.transactions - before).toBe(2);
    expect(await repo.counts()).toEqual({ points: 1, incidents: 1, cancels: 0, shareEnds: 0 });
    expect(await repo.counts("someone-else")).toEqual({ points: 0, incidents: 0, cancels: 0, shareEnds: 0 });
  });

  it("rows and kv writes are atomic: a failing row rolls back the kv write", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    const kv = createKv(async () => db);
    // A kv value that can't be serialised throws inside the transaction, after the row insert.
    await expect(
      repo.insert([incident("i0")], [{ key: "incident.current", value: { id: "i0", bad: BigInt(1) } }]),
    ).rejects.toThrow();
    expect(await repo.counts()).toEqual({ points: 0, incidents: 0, cancels: 0, shareEnds: 0 });
    expect(await kv.get("incident.current")).toBeNull();

    await repo.insert([incident("i0")], [{ key: "incident.current", value: { id: "i0" } }]);
    expect(await kv.get("incident.current")).toEqual({ id: "i0" });
  });

  it("eviction over the cap drops SHARING first, thins old SOS, never touches incident/cancel rows", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW, maxPoints: 4 });
    await repo.insert([incident("i1"), { ...incident("cancel:i1"), kind: "cancel", priority: PRIORITY.cancel }]);
    await repo.insert([
      point("sos-a", NOW - 40 * 60_000, "SOS"),
      point("sos-b", NOW - 30 * 60_000, "SOS"),
      point("sos-c", NOW - 20 * 60_000, "SOS"),
      point("sh-1", NOW - 15 * 60_000, "SHARING"),
      point("sh-2", NOW - 1000, "SHARING"),
      point("sos-new", NOW - 500, "SOS"),
    ]);
    const left = (await db.getAllAsync<{ id: string }>("SELECT id FROM outbox ORDER BY id")).map((r) => r.id);
    // 6 points, cap 4: both SHARING evicted; no thinning needed.
    expect(left).toEqual(["cancel:i1", "i1", "sos-a", "sos-b", "sos-c", "sos-new"]);

    await repo.insert([point("sos-newer", NOW - 100, "SOS")]); // 5 > 4 → thin old SOS: drop sos-b
    const left2 = (await db.getAllAsync<{ id: string }>("SELECT id FROM outbox ORDER BY id")).map((r) => r.id);
    expect(left2).toEqual(["cancel:i1", "i1", "sos-a", "sos-c", "sos-new", "sos-newer"]);
  });

  it("the cap COUNT(*) runs once per ~1 % of the cap in new points, not on every insert", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW, maxPoints: 5_000 });
    const spy = jest.spyOn(db, "getFirstAsync");
    const counts = () => spy.mock.calls.filter((c) => String(c[0]).includes("COUNT(*)")).length;
    await repo.insert([point("p0", NOW - 1000, "SOS")]); // first insert in this context: checks
    for (let i = 1; i <= 49; i++) await repo.insert([point(`p${i}`, NOW - 1000 + i, "SOS")]);
    expect(counts()).toBe(1);
    await repo.insert([point("p50", NOW, "SOS")]); // 50 new points since the check = 1 % of 5 000
    expect(counts()).toBe(2);
  });

  it("TTL deletes only old points, never incidents", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    await repo.insert([incident("i1"), point("old", NOW - 49 * 3_600_000, "SOS"), point("ok", NOW, "SOS")]);
    expect(await repo.deleteExpiredPoints(NOW - 48 * 3_600_000)).toBe(1);
    expect(await repo.counts()).toEqual({ points: 1, incidents: 1, cancels: 0, shareEnds: 0 });
  });

  it("markAttempt reports only rows that still exist; deleteIfUnsent only when attempts = 0", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    await repo.insert([incident("i1"), point("p1", NOW, "SOS"), point("p2", NOW, "SOS")]);
    expect(await repo.markAttempt(["p1", "gone", "p2"])).toEqual(["p1", "p2"]);
    expect(await repo.markAttempt(["gone"])).toEqual([]);
    expect(await repo.deleteIfUnsent("p1")).toBe(false);
    expect(await repo.deleteIfUnsent("i1")).toBe(true);
  });

  it("head returns all non-point rows plus the oldest N points, excluding ids", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    await repo.insert([point("p3", 3, "SOS"), point("p1", 1, "SOS"), point("p2", 2, "SOS"), incident("i1")]);
    expect((await repo.head("u1", 2)).map((r) => r.id)).toEqual(["i1", "p1", "p2"]);
    expect((await repo.head("u1", 2, ["p1"])).map((r) => r.id)).toEqual(["i1", "p2", "p3"]);
    expect(await repo.head("u2", 2)).toEqual([]);
  });

  it("user scoping: adopt orphans, purge other users, purge all", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    await repo.insert([{ ...point("o", 1, "SOS"), userId: "" }, { ...point("x", 1, "SOS"), userId: "u2" }]);
    await repo.adoptOrphans("u1");
    expect((await repo.head("u1", 10)).map((r) => r.id)).toEqual(["o"]);
    expect(await repo.deleteOtherUsers("u1")).toBe(1);
    expect(await repo.deleteAll()).toBe(1);
  });

  it("deleteAllExceptKinds keeps share_end rows only", async () => {
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    await repo.insert([
      point("p", 1, "SHARING"),
      incident("i1"),
      { ...incident("share_end:s1"), kind: "share_end", priority: PRIORITY.share_end },
    ]);
    expect(await repo.deleteAllExceptKinds(["share_end"])).toBe(2);
    expect(await repo.counts()).toEqual({ points: 0, incidents: 0, cancels: 0, shareEnds: 1 });
  });
});

describe("hydrateFromKv", () => {
  it("fills tracking and incident stores from kv + outbox count", async () => {
    await migrate(db);
    const kv = createKv(async () => db);
    const repo = createSqliteRepo(async () => db, { now: () => NOW });
    await repo.insert([point("p1", NOW, "SOS")]);
    await kv.set("tracking.mode", "SOS");
    await kv.set("fix.last", { lat: 1, lng: 2, acc: 3, at: 4 });
    await kv.set("upload.lastOkAt", 42);
    await kv.set("outbox.blocked", "AUTH");
    await kv.set("incident.current", { id: "i1", phase: "QUEUED" });
    await hydrateFromKv(kv, async () => db);
    expect(useTracking.getState()).toMatchObject({
      mode: "SOS",
      lastFix: { lat: 1, lng: 2, acc: 3, at: 4 },
      lastUploadOkAt: 42,
      uploadBlocked: "AUTH",
      outboxCount: 1,
      share: null,
    });
    expect(useIncident.getState().current).toEqual({ id: "i1", phase: "QUEUED" });
  });
});

describe("one serialised connection (no 'database is locked')", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("node:fs") as typeof import("node:fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const os = require("node:os") as typeof import("node:os");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("node:path") as typeof import("node:path");
  let dir: string;
  let raw: TestDb;
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "safetrack-db-"));
    raw = openExpoLikeTestDb(path.join(dir, "safetrack.db"));
    await migrate(raw);
  });
  afterEach(() => {
    raw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** An outbox transaction (SOS row + kv), the SOS engine persist and a location batch, all at once. */
  const burst = (target: TestDb) => {
    const repo = createSqliteRepo(async () => target, { now: () => NOW });
    const kv = createKv(async () => target);
    return Promise.allSettled([
      repo.insert([incident("i1")], [{ key: "incident.current", value: { id: "i1", phase: "QUEUED" } }]),
      kv.set("incident.current", { id: "i1", phase: "PENDING" }),
      repo.insert([point("p1", NOW, "SOS"), point("p2", NOW + 1, "SOS")]),
      kv.set("fix.last", { lat: 1, lng: 2, acc: 3, at: NOW }),
    ]);
  };

  it("reproduces the bug on the expo-like two-connection setup", async () => {
    const results = await burst(raw);
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(failed.length).toBeGreaterThan(0);
    expect(String(failed[0]!.reason)).toMatch(/locked/i);
  });

  it("the serialised handle runs the same burst with no lock errors, in call order", async () => {
    const db2 = serializeDb(raw) as TestDb;
    const results = await burst(db2);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const kv = createKv(async () => db2);
    // The plain kv.set ran after the transaction that also wrote incident.current: the later write wins.
    expect(await kv.get("incident.current")).toEqual({ id: "i1", phase: "PENDING" });
    expect(await kv.get("fix.last")).toEqual({ lat: 1, lng: 2, acc: 3, at: NOW });
    const repo = createSqliteRepo(async () => db2, { now: () => NOW });
    expect(await repo.counts()).toEqual({ points: 2, incidents: 1, cancels: 0, shareEnds: 0 });
  });

  it("a failing transaction rolls back and does not block later statements", async () => {
    const db2 = serializeDb(raw) as TestDb;
    const kv = createKv(async () => db2);
    const failing = db2.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync("INSERT INTO kv (key, value, updated_at) VALUES ('fix.last', '1', 0)");
      throw new Error("boom");
    });
    const after = kv.set("tracking.mode", "SOS");
    await expect(failing).rejects.toThrow("boom");
    await after;
    expect(await kv.get("fix.last")).toBeNull();
    expect(await kv.get("tracking.mode")).toBe("SOS");
  });
});
