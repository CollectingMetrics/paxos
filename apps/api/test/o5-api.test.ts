import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Regression tests for the API audit. */
const emits: { rooms: string[]; event: string; payload: unknown }[] = [];
vi.mock("../src/realtime/socket.js", async (orig) => ({
  ...(await orig<typeof import("../src/realtime/socket.js")>()),
  emitTo: (rooms: string[], event: string, payload: unknown) => emits.push({ rooms, event, payload }),
}));
vi.mock("../src/modules/notify/telegram.js", async (orig) => ({
  ...(await orig<typeof import("../src/modules/notify/telegram.js")>()),
  sendTelegram: vi.fn(async () => ({ ok: true as const })),
}));

const { createApp } = await import("../src/app.js");
const { prisma } = await import("../src/db.js");
const { createIncidentShare } = await import("../src/modules/incidents/incidentShare.js");
const { changeStatus, clampTriggeredAt, retriggerIfStale, TRIGGER_BACKDATE_MAX_MS } = await import("../src/modules/incidents/service.js");
const { incidentForPoint } = await import("../src/modules/tracking/tracking.routes.js");
const { canJoinIncident, originAllowed } = await import("../src/realtime/socket.js");
const { lockedFor, MAX_FAILS_ACCOUNT, MAX_FAILS_RESPONDER, recordFailure, recordSuccess, resetLoginGuard } = await import(
  "../src/lib/loginGuard.js"
);
const { sendVia, TELEGRAM_SEND_TIMEOUT_MS } = await import("../src/modules/notify/telegram.js");
const { DISPATCH_LEASE_MS } = await import("../src/modules/notify/dispatcher.js");
const sim = await import("../../../scripts/simulate-incident.ts");
const { cleanup, makeActiveIncident, makeUser } = await import("./helpers.js");

afterAll(cleanup);
beforeEach(() => {
  emits.length = 0;
});
const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);
const tokenOf = (url: string) => url.split("/").pop()!;
const addPoint = (userId: string, at: Date, lat: number, lng: number, incidentId: string | null = null) =>
  prisma.locationPoint.create({ data: { id: randomUUID(), userId, incidentId, lat, lng, recordedAt: at } });

describe("personal share never leaks history from before the share", () => {
  it("trail excludes points recorded before share.createdAt", async () => {
    const { user, token } = await makeUser();
    await addPoint(user.id, minsAgo(25), 1.11111, 2.22222);
    const share = await request(app).post("/api/shares").set(auth(token)).send({ minutes: 15 }).expect(201);
    await request(app)
      .post("/api/locations")
      .set(auth(token))
      .send({ points: [{ id: randomUUID(), lat: 3.3, lng: 4.4, recordedAt: new Date().toISOString() }] })
      .expect(200);
    const res = await request(app).get(`/api/public/track/${tokenOf(share.body.url)}`).expect(200);
    expect(res.body.trail.map((p: { lat: number }) => p.lat)).toEqual([3.3]);
    // An old `since` cannot widen it either.
    const since = await request(app).get(`/api/public/track/${tokenOf(share.body.url)}?since=${minsAgo(60).toISOString()}`).expect(200);
    expect(since.body.trail.some((p: { lat: number }) => p.lat === 1.11111)).toBe(false);
  });

  it("a live SOS shown on a personal share still starts no earlier than the share", async () => {
    const { user, token } = await makeUser();
    await makeActiveIncident(user.id, { triggeredAt: minsAgo(10) });
    await addPoint(user.id, minsAgo(8), 7.7, 7.7); // during the SOS, before the share existed
    const share = await request(app).post("/api/shares").set(auth(token)).send({ minutes: 15 }).expect(201);
    await addPoint(user.id, new Date(), 8.8, 8.8);
    const res = await request(app).get(`/api/public/track/${tokenOf(share.body.url)}`).expect(200);
    expect(res.body.incident).not.toBeNull();
    expect(res.body.trail.map((p: { lat: number }) => p.lat)).toEqual([8.8]);
  });
});

describe("responders never see a closed incident's user's current position", () => {
  it("closed: lastPosition is the incident's own last point (≤ resolvedAt), never a later fix", async () => {
    const { user } = await makeUser();
    const { token: resp } = await makeUser({ role: "RESPONDER" });
    const incident = await makeActiveIncident(user.id, { triggeredAt: minsAgo(5) });
    await addPoint(user.id, minsAgo(3), 11.1, 22.2, incident.id);
    await changeStatus(incident.id, "userSafe", { actor: "USER", ownerId: user.id });
    // A later fix moves User.last* (e.g. personal sharing after the SOS).
    await prisma.user.update({ where: { id: user.id }, data: { lastLat: 55.5, lastLng: 66.6, lastAt: new Date() } });

    const list = await request(app).get("/api/responder/incidents?scope=closed").set(auth(resp)).expect(200);
    const item = list.body.find((i: { id: string }) => i.id === incident.id);
    expect(item.lastPosition).toMatchObject({ lat: 11.1, lng: 22.2 });
    const detail = await request(app).get(`/api/responder/incidents/${incident.id}`).set(auth(resp)).expect(200);
    expect(detail.body.lastPosition).toMatchObject({ lat: 11.1, lng: 22.2 });
    const resolvedAt = new Date(detail.body.resolvedAt).getTime();
    expect(new Date(detail.body.lastPosition.recordedAt).getTime()).toBeLessThanOrEqual(resolvedAt);
  });

  it("closed without any incident point: lastPosition is null; live: still the user's live position", async () => {
    const { user } = await makeUser();
    const { token: resp } = await makeUser({ role: "RESPONDER" });
    const live = await makeActiveIncident(user.id);
    await prisma.user.update({ where: { id: user.id }, data: { lastLat: 1.5, lastLng: 2.5, lastAt: new Date() } });
    const open = await request(app).get(`/api/responder/incidents/${live.id}`).set(auth(resp)).expect(200);
    expect(open.body.lastPosition).toMatchObject({ lat: 1.5, lng: 2.5 });
    await changeStatus(live.id, "userSafe", { actor: "USER", ownerId: user.id });
    const closed = await request(app).get(`/api/responder/incidents/${live.id}`).set(auth(resp)).expect(200);
    expect(closed.body.lastPosition).toBeNull();
  });
});

describe("client triggeredAt is bounded; server logic runs on server time", () => {
  it("clampTriggeredAt keeps [now − 15 min, now]", () => {
    const now = new Date();
    expect(clampTriggeredAt(new Date("2020-01-01T00:00:00Z"), now).getTime()).toBe(now.getTime() - TRIGGER_BACKDATE_MAX_MS);
    expect(clampTriggeredAt(new Date(now.getTime() + 3600_000), now).getTime()).toBe(now.getTime());
    const fiveAgo = new Date(now.getTime() - 5 * 60_000);
    expect(clampTriggeredAt(fiveAgo, now).getTime()).toBe(fiveAgo.getTime());
  });

  it("a backdated SOS (queued offline) is still accepted, stored clamped, and a quick second press doesn't RETRIGGER", async () => {
    const { token } = await makeUser();
    const id = randomUUID();
    const res = await request(app)
      .post("/api/incidents")
      .set(auth(token))
      .send({ id, lat: null, lng: null, triggeredAt: "2020-01-01T00:00:00Z" })
      .expect(201);
    expect(new Date(res.body.triggeredAt).getTime()).toBeGreaterThanOrEqual(Date.now() - TRIGGER_BACKDATE_MAX_MS - 5000);
    await prisma.incident.update({ where: { id }, data: { status: "ACTIVE", activatedAt: new Date() } });
    await request(app).post("/api/incidents").set(auth(token)).send({ id: randomUUID(), lat: null, lng: null, triggeredAt: new Date().toISOString() }).expect(200);
    expect(await prisma.incidentEvent.count({ where: { incidentId: id, type: "RETRIGGERED" } })).toBe(0);
  });

  it("retriggerIfStale measures from activatedAt / createdAt, not triggeredAt", async () => {
    const { user } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    // A legacy row with a far-past client triggeredAt but a fresh server activation.
    await prisma.incident.update({ where: { id: incident.id }, data: { triggeredAt: new Date("2020-01-01T00:00:00Z") } });
    const row = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(await retriggerIfStale(row)).toBeNull();
  });

  it("incidentForPoint never attaches a backlog older than createdAt − 15 min, even for a legacy backdated row", () => {
    const now = new Date();
    const span = { id: "i1", status: "ACTIVE", triggeredAt: new Date("2020-01-01T00:00:00Z"), resolvedAt: null, createdAt: now };
    expect(incidentForPoint(minsAgo(60), [span], now)).toBeNull();
    expect(incidentForPoint(minsAgo(10), [span], now)).toBe("i1"); // offline SOS backfill still lands
  });

  it("the incident share trail starts at the bounded span start", async () => {
    const { user } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    await prisma.incident.update({ where: { id: incident.id }, data: { triggeredAt: new Date("2020-01-01T00:00:00Z") } });
    await addPoint(user.id, minsAgo(120), 9.9, 9.9); // unrelated history
    await addPoint(user.id, new Date(), 1.2, 3.4, incident.id);
    const url = await createIncidentShare(incident.id, user.id);
    const res = await request(app).get(`/api/public/track/${tokenOf(url)}`).expect(200);
    expect(res.body.trail.map((p: { lat: number }) => p.lat)).toEqual([1.2]);
  });
});

describe("a personal-share guardian gets live incident:update", () => {
  it("post-grace events go to the personal share room (public payload); grace-window events don't", async () => {
    const { user, token } = await makeUser();
    const share = await request(app).post("/api/shares").set(auth(token)).send({ minutes: 15 }).expect(201);
    const room = `share:${share.body.id}`;

    // PENDING create + cancel in grace: nothing for the guardian.
    const pendingId = randomUUID();
    await request(app).post("/api/incidents").set(auth(token)).send({ id: pendingId, lat: null, lng: null, triggeredAt: new Date().toISOString() }).expect(201);
    await request(app).post(`/api/incidents/${pendingId}/cancel`).set(auth(token)).expect(200);
    expect(emits.filter((e) => e.event === "incident:update" && e.rooms.includes(room))).toHaveLength(0);

    const incident = await makeActiveIncident(user.id);
    await changeStatus(incident.id, "ack", { actor: "RESPONDER:Desk Secret", responderVisible: true });
    const got = emits.filter((e) => e.event === "incident:update" && e.rooms.includes(room));
    expect(got).toHaveLength(1);
    const payload = got[0]!.payload as { id: string; status: string; event: { type: string; actor: string; note: string | null } };
    expect(payload).toMatchObject({ id: incident.id, status: "ACKNOWLEDGED" });
    expect(payload.event.actor).toBe("RESPONDER"); // names stripped
    // The private payload (responder name) never goes to a share room.
    expect(emits.some((e) => e.rooms.includes(room) && JSON.stringify(e.payload).includes("Desk Secret"))).toBe(false);
  });
});

describe("grace-cancelled incidents stay invisible to responders", () => {
  it("not in the closed list, detail 404, no responder actions, no join:incident", async () => {
    const { user, token } = await makeUser();
    const { user: respUser, token: resp } = await makeUser({ role: "RESPONDER" });
    const id = randomUUID();
    await request(app).post("/api/incidents").set(auth(token)).send({ id, lat: 1, lng: 1, triggeredAt: new Date().toISOString() }).expect(201);
    await request(app).post(`/api/incidents/${id}/cancel`).set(auth(token)).expect(200);
    expect((await prisma.incident.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELLED");

    const list = await request(app).get("/api/responder/incidents?scope=closed").set(auth(resp)).expect(200);
    expect(list.body.some((i: { id: string }) => i.id === id)).toBe(false);
    await request(app).get(`/api/responder/incidents/${id}`).set(auth(resp)).expect(404);
    await request(app).post(`/api/responder/incidents/${id}/note`).set(auth(resp)).send({ text: "x" }).expect(404);
    expect(await canJoinIncident({ id: respUser.id, role: "RESPONDER", name: "R" }, { id })).toBeNull();
    expect(await canJoinIncident({ id: user.id, role: "USER", name: "U" }, { id })).toBe(id); // owner still may
  });

  it("responders can't join a PENDING incident's room either", async () => {
    const { token } = await makeUser();
    const { user: respUser } = await makeUser({ role: "RESPONDER" });
    const id = randomUUID();
    await request(app).post("/api/incidents").set(auth(token)).send({ id, lat: null, lng: null, triggeredAt: new Date().toISOString() }).expect(201);
    expect(await canJoinIncident({ id: respUser.id, role: "RESPONDER", name: "R" }, { id })).toBeNull();
  });
});

describe("login lockout is per (account, IP) with a high per-account ceiling", () => {
  beforeEach(() => resetLoginGuard());
  const key = "desk@test.local";

  it("an attacker's IP locks only itself; the responder on another IP can still log in", () => {
    for (let i = 0; i < MAX_FAILS_RESPONDER; i++) recordFailure(key, "6.6.6.6");
    expect(lockedFor(key, "6.6.6.6")).toBeGreaterThan(0);
    expect(lockedFor(key, "10.0.0.1")).toBe(0);
  });

  it("distributed guessing hits the account ceiling, except from an IP that logged in before", () => {
    recordSuccess(key, "10.0.0.1"); // the control room's machine
    for (let i = 0; i < MAX_FAILS_ACCOUNT; i++) recordFailure(key, `7.7.${Math.floor(i / 4)}.${i % 4}`);
    expect(lockedFor(key, "8.8.8.8")).toBeGreaterThan(0);
    expect(lockedFor(key, "10.0.0.1")).toBe(0);
  });

  it("over HTTP: failures from one IP don't lock the account from another IP", async () => {
    const { prisma: db } = await import("../src/db.js");
    const bcrypt = (await import("bcryptjs")).default;
    const email = `o5-${randomUUID().slice(0, 8)}@test.local`;
    const u = await db.user.create({
      data: { name: "Desk", phone: `+9196${Math.floor(10000000 + Math.random() * 90000000)}`, email, role: "RESPONDER", passwordHash: await bcrypt.hash("right-pass-123", 4) },
    });
    try {
      for (let i = 0; i < MAX_FAILS_RESPONDER; i++) {
        await request(app).post("/api/auth/login").set("X-Forwarded-For", "203.0.113.9").send({ login: email, password: `nope-${i}` });
      }
      const blocked = await request(app).post("/api/auth/login").set("X-Forwarded-For", "203.0.113.9").send({ login: email, password: "right-pass-123" });
      expect(blocked.status).toBe(429);
      const ok = await request(app).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.7").send({ login: email, password: "right-pass-123" });
      expect(ok.status).toBe(200);
    } finally {
      await db.user.delete({ where: { id: u.id } });
    }
  });
});

describe("Telegram sends are bounded well below the dispatch lease", () => {
  it("timeout < lease, and a hanging send resolves as a failure", async () => {
    expect(TELEGRAM_SEND_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
    expect(TELEGRAM_SEND_TIMEOUT_MS * 2).toBeLessThan(DISPATCH_LEASE_MS);
    const hanging = {
      sendMessage: (_c: string, _t: string, _o: object, signal: AbortSignal) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
    };
    const t0 = Date.now();
    const r = await sendVia(hanging, "1", "hi", {}, 50);
    expect(r.ok).toBe(false);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("simulator guards", () => {
  it("single instance: a live holder blocks, a dead holder's lock is taken over", () => {
    const lock = path.join(os.tmpdir(), `st-sim-test-${randomUUID()}.lock`);
    try {
      const release = sim.acquireLock(lock, process.pid);
      expect(release).not.toBeNull();
      expect(sim.acquireLock(lock, 999_999_1)).toBeNull(); // another process while we hold it
      release!();
      expect(fs.existsSync(lock)).toBe(false);
      fs.writeFileSync(lock, "999999999"); // crashed run
      const again = sim.acquireLock(lock, process.pid);
      expect(again).not.toBeNull();
      again!();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  });

  it("refuses non-local databases and prints no coordinates or credentials", () => {
    expect(sim.isLocalDatabase("postgresql://u:p@localhost:5432/db")).toBe(true);
    expect(sim.isLocalDatabase("postgresql://u:p@ep-x.neon.tech/db")).toBe(false);
    expect(sim.isLocalDatabase(undefined)).toBe(false);
    expect(sim.formatStep(3, 77, "ACTIVE")).not.toMatch(/\d+\.\d{3,}/);
    const src = fs.readFileSync(path.resolve(import.meta.dirname, "../../../scripts/simulate-incident.ts"), "utf-8");
    expect(src).not.toContain("change-me");
    expect(src).not.toContain("toFixed(5)");
    expect(src).toContain("tokenVersion: victim.tokenVersion");
  });
});

describe("public location payload carries no user id", () => {
  it("share rooms get {lat,lng,...} only; incident/responder rooms keep userId", async () => {
    const { user, token } = await makeUser();
    const share = await request(app).post("/api/shares").set(auth(token)).send({ minutes: 15 }).expect(201);
    await makeActiveIncident(user.id);
    emits.length = 0;
    await request(app)
      .post("/api/locations")
      .set(auth(token))
      .send({ points: [{ id: randomUUID(), lat: 5, lng: 5, recordedAt: new Date().toISOString() }] })
      .expect(200);
    const loc = emits.filter((e) => e.event === "location");
    const toShare = loc.find((e) => e.rooms.includes(`share:${share.body.id}`))!;
    expect(toShare.payload).not.toHaveProperty("userId");
    expect(toShare.rooms.includes("responders")).toBe(false);
    const toResp = loc.find((e) => e.rooms.includes("responders"))!;
    expect(toResp.payload).toHaveProperty("userId", user.id);
  });
});

describe("Socket.io Origin check matches CORS", () => {
  it("prod: only PUBLIC_URL's origin (or no Origin header); dev: any", () => {
    const pub = "https://safetrack.example.com";
    expect(originAllowed("https://safetrack.example.com", true, pub)).toBe(true);
    expect(originAllowed(undefined, true, pub)).toBe(true);
    expect(originAllowed("https://evil.example", true, pub)).toBe(false);
    expect(originAllowed("not a url", true, pub)).toBe(false);
    expect(originAllowed("https://evil.example", false, pub)).toBe(true);
  });
});
