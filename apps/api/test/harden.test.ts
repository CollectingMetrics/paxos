import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { lockedFor, MAX_FAILS_RESPONDER, recordFailure, resetLoginGuard } from "../src/lib/loginGuard.js";
import { BCRYPT_COST, isCommonPassword } from "../src/lib/passwords.js";
import { runRetentionPurge } from "../src/modules/incidents/jobs.js";
import { cleanup, makeActiveIncident, makeGuardian, makeUser, randomPhone } from "./helpers.js";

/** Hardening: cookie sessions, revocation, login guard, retention, delivery audit, location batches, health. */
const app = createApp();
let ipSeq = 1;
/** trust proxy = 1: a distinct X-Forwarded-For per request keeps per-IP limiters out of the per-account tests. */
const ip = () => `10.0.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}`;
const extraUsers: string[] = [];

afterAll(async () => {
  await prisma.incident.deleteMany({ where: { userId: { in: extraUsers } } });
  await prisma.user.deleteMany({ where: { id: { in: extraUsers } } });
  await cleanup();
});
beforeEach(() => resetLoginGuard());

async function makeLoginUser(role: "USER" | "RESPONDER", password = "correct-horse-battery") {
  const email = role === "RESPONDER" ? `resp-${randomUUID().slice(0, 8)}@test.local` : null;
  const user = await prisma.user.create({
    data: { name: role === "RESPONDER" ? "Desk One" : "Mira", phone: randomPhone(), email, role, passwordHash: await bcrypt.hash(password, 4) },
  });
  extraUsers.push(user.id);
  return { user, login: email ?? user.phone, password };
}

const cookieOf = (res: request.Response) => {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith("st_session=")) ?? null;
};

describe("web session cookie", () => {
  it("web login sets an HttpOnly SameSite=Strict cookie and returns no token", async () => {
    const { login, password } = await makeLoginUser("RESPONDER");
    const res = await request(app).post("/api/auth/login").set("X-Forwarded-For", ip()).send({ login, password, web: true });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeUndefined();
    expect(res.body.user.role).toBe("RESPONDER");
    const cookie = cookieOf(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\//);
  });

  it("the X-SafeTrack-Client: web header alone also selects the cookie", async () => {
    const { login, password } = await makeLoginUser("RESPONDER");
    const res = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", ip())
      .set("X-SafeTrack-Client", "web")
      .send({ login, password });
    expect(cookieOf(res)).not.toBeNull();
    expect(res.body.token).toBeUndefined();
  });

  it("mobile bearer flow is unchanged: token in the body, no cookie", async () => {
    const { login, password } = await makeLoginUser("USER");
    const res = await request(app).post("/api/auth/login").set("X-Forwarded-For", ip()).send({ login, password });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(cookieOf(res)).toBeNull();
    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
  });

  it("a USER account logging in on the web gets no session (its phone session can't be revoked by the web)", async () => {
    const { login, password } = await makeLoginUser("USER");
    const res = await request(app).post("/api/auth/login").set("X-Forwarded-For", ip()).send({ login, password, web: true });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeUndefined();
    expect(cookieOf(res)).toBeNull();
  });

  it("cookie authenticates reads; cookie mutations need X-SafeTrack-Client (CSRF); logout revokes", async () => {
    const { login, password } = await makeLoginUser("RESPONDER");
    const agent = request.agent(app);
    const li = await agent.post("/api/auth/login").set("X-Forwarded-For", ip()).send({ login, password, web: true });
    const cookie = cookieOf(li)!.split(";")[0]!;

    expect((await agent.get("/api/auth/me")).status).toBe(200);
    expect((await agent.get("/api/responder/incidents")).status).toBe(200);

    const csrf = await agent.post("/api/auth/refresh");
    expect(csrf.status).toBe(403);
    expect(csrf.body.error.code).toBe("CSRF_REJECTED");

    const refreshed = await agent.post("/api/auth/refresh").set("X-SafeTrack-Client", "web");
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.token).toBeUndefined();
    expect(cookieOf(refreshed)).not.toBeNull();

    const out = await agent.post("/api/auth/logout").set("X-SafeTrack-Client", "web");
    expect(out.status).toBe(204);
    expect(cookieOf(out)).toMatch(/st_session=;/);

    // The old cookie value is revoked server-side (tokenVersion bumped), not just deleted in the browser.
    const replay = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe("TOKEN_REVOKED");
  });

  it("logout without a session is a harmless 204", async () => {
    expect((await request(app).post("/api/auth/logout")).status).toBe(204);
  });

  it("bearer requests never need the CSRF header", async () => {
    const { token } = await makeUser();
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
  });
});

describe("revocation and role re-read", () => {
  it("a demoted responder loses /responder access on the next request", async () => {
    const { user, token } = await makeUser({ role: "RESPONDER" });
    expect((await request(app).get("/api/responder/incidents").set("Authorization", `Bearer ${token}`)).status).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { role: "USER" } });
    expect((await request(app).get("/api/responder/incidents").set("Authorization", `Bearer ${token}`)).status).toBe(403);
  });
});

describe("login hardening", () => {
  it("unknown accounts still run one bcrypt compare (timing equalised) and get the same 401", async () => {
    const spy = vi.spyOn(bcrypt, "compare");
    const res = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", ip())
      .send({ login: randomPhone(), password: "whatever-123" });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe("Wrong phone/email or password");
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("locks an account after repeated failures, even for the right password (per account + IP)", async () => {
    const { login, password } = await makeLoginUser("USER");
    const attacker = ip();
    for (let i = 0; i < 10; i++) {
      const r = await request(app).post("/api/auth/login").set("X-Forwarded-For", attacker).send({ login, password: `wrong-${i}` });
      expect(r.status).toBe(401);
    }
    const locked = await request(app).post("/api/auth/login").set("X-Forwarded-For", attacker).send({ login, password });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    // The owner on another IP is not locked out by someone else's guessing.
    const owner = await request(app).post("/api/auth/login").set("X-Forwarded-For", ip()).send({ login, password });
    expect(owner.status).toBe(200);
  });

  it("responder (email) logins have the stricter per-account budget", () => {
    const key = "desk@test.local";
    for (let i = 0; i < MAX_FAILS_RESPONDER; i++) recordFailure(key);
    expect(lockedFor(key)).toBeGreaterThan(0);
    const phone = "+919800000000";
    for (let i = 0; i < MAX_FAILS_RESPONDER; i++) recordFailure(phone);
    expect(lockedFor(phone)).toBe(0);
  });

  it("register hashes with bcrypt cost 12 and refuses common passwords", async () => {
    expect(isCommonPassword("Password123")).toBe(true);
    expect(isCommonPassword("perfbench-123")).toBe(false);
    const weak = await request(app)
      .post("/api/auth/register")
      .set("X-Forwarded-For", ip())
      .send({ name: "Asha", phone: randomPhone(), password: "password123" });
    expect(weak.status).toBe(400);

    const phone = randomPhone();
    const ok = await request(app)
      .post("/api/auth/register")
      .set("X-Forwarded-For", ip())
      .send({ name: "Asha", phone, password: "kite-river-lamp-9" });
    expect(ok.status).toBe(201);
    extraUsers.push(ok.body.user.id);
    const row = await prisma.user.findUniqueOrThrow({ where: { phone } });
    expect(bcrypt.getRounds(row.passwordHash)).toBe(BCRYPT_COST);

    const again = await request(app)
      .post("/api/auth/register")
      .set("X-Forwarded-For", ip())
      .send({ name: "Asha", phone, password: "kite-river-lamp-9" });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("PHONE_TAKEN");
  });
});

describe("retention and account deletion", () => {
  it("DELETE /api/auth/me removes the user and everything tied to it", async () => {
    const { user, token } = await makeUser();
    const g = await makeGuardian(user.id, { linked: true });
    const incident = await makeActiveIncident(user.id);
    await prisma.incident.update({ where: { id: incident.id }, data: { status: "RESOLVED", resolvedAt: new Date() } });
    await prisma.notification.create({ data: { incidentId: incident.id, guardianId: g.id, guardianName: g.name, status: "SENT" } });
    await prisma.locationPoint.create({ data: { id: randomUUID(), userId: user.id, lat: 1, lng: 1, recordedAt: new Date() } });

    const res = await request(app).delete("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(204);
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await prisma.incident.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.guardian.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.locationPoint.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.notification.count({ where: { incidentId: incident.id } })).toBe(0);
  });

  it("refuses to delete an account while an SOS is open", async () => {
    const { user, token } = await makeUser();
    await makeActiveIncident(user.id);
    const res = await request(app).delete("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SOS_OPEN");
  });

  it("purges plain points after 30 days and incident points 90 days after close", async () => {
    const { user } = await makeUser();
    const day = 24 * 3600_000;
    const now = Date.now();
    const oldClosed = await makeActiveIncident(user.id, { triggeredAt: new Date(now - 100 * day) });
    await prisma.incident.update({ where: { id: oldClosed.id }, data: { status: "RESOLVED", resolvedAt: new Date(now - 95 * day) } });
    const recentClosed = await makeActiveIncident(user.id, { triggeredAt: new Date(now - 40 * day) });
    await prisma.incident.update({ where: { id: recentClosed.id }, data: { status: "RESOLVED", resolvedAt: new Date(now - 39 * day) } });
    const pt = (incidentId: string | null, ageDays: number) => ({
      id: randomUUID(),
      userId: user.id,
      incidentId,
      lat: 1,
      lng: 1,
      recordedAt: new Date(now - ageDays * day),
    });
    const keepFresh = pt(null, 5);
    const dropPlain = pt(null, 31);
    const dropOldIncident = pt(oldClosed.id, 100);
    const keepRecentIncident = pt(recentClosed.id, 40);
    await prisma.locationPoint.createMany({ data: [keepFresh, dropPlain, dropOldIncident, keepRecentIncident] });

    await runRetentionPurge();
    const left = new Set((await prisma.locationPoint.findMany({ where: { userId: user.id }, select: { id: true } })).map((p) => p.id));
    expect(left.has(keepFresh.id)).toBe(true);
    expect(left.has(keepRecentIncident.id)).toBe(true);
    expect(left.has(dropPlain.id)).toBe(false);
    expect(left.has(dropOldIncident.id)).toBe(false);
  });
});

describe("POST /api/locations · batch validation and incident attach", () => {
  const point = (recordedAt: Date, id = randomUUID()) => ({ id, lat: 12.9, lng: 77.6, accuracy: 5, battery: 50, recordedAt: recordedAt.toISOString() });

  it("idempotent retries are accepted; another user's point id is not", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const p = point(new Date());
    const first = await request(app).post("/api/locations").set("Authorization", `Bearer ${a.token}`).send({ points: [p] });
    expect(first.status).toBe(200);
    expect(first.body.accepted).toEqual([p.id]);
    const retry = await request(app).post("/api/locations").set("Authorization", `Bearer ${a.token}`).send({ points: [p] });
    expect(retry.body.accepted).toEqual([p.id]);
    const stolen = await request(app).post("/api/locations").set("Authorization", `Bearer ${b.token}`).send({ points: [p] });
    expect(stolen.body.accepted).toEqual([]);
    expect(first.body.mode).toBe("OFF");
  });

  it("clamps points stamped more than 5 s in the future to now", async () => {
    const { user, token } = await makeUser();
    const p = point(new Date(Date.now() + 30_000));
    await request(app).post("/api/locations").set("Authorization", `Bearer ${token}`).send({ points: [p] });
    const row = await prisma.locationPoint.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.recordedAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.lastAt!.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("attaches points by recordedAt: SOS backfill after resolve lands on the incident, older backlog does not", async () => {
    const { user, token } = await makeUser();
    const t0 = Date.now() - 20 * 60_000;
    const incident = await makeActiveIncident(user.id, { triggeredAt: new Date(t0) });
    await prisma.incident.update({ where: { id: incident.id }, data: { status: "RESOLVED", resolvedAt: new Date(t0 + 5 * 60_000) } });

    const during = point(new Date(t0 + 60_000));
    const before = point(new Date(t0 - 60_000));
    const after = point(new Date(t0 + 10 * 60_000));
    const res = await request(app).post("/api/locations").set("Authorization", `Bearer ${token}`).send({ points: [during, before, after] });
    expect(res.status).toBe(200);
    expect(res.body.accepted).toHaveLength(3);
    const rows = await prisma.locationPoint.findMany({ where: { id: { in: [during.id, before.id, after.id] } } });
    const byId = new Map(rows.map((r) => [r.id, r.incidentId]));
    expect(byId.get(during.id)).toBe(incident.id);
    expect(byId.get(before.id)).toBeNull();
    expect(byId.get(after.id)).toBeNull();
  });

  it("an open SOS reports mode SOS and tags live points", async () => {
    const { user, token } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    const p = point(new Date());
    const res = await request(app).post("/api/locations").set("Authorization", `Bearer ${token}`).send({ points: [p] });
    expect(res.body.mode).toBe("SOS");
    expect(res.body.incidentStatus).toBe("ACTIVE");
    expect((await prisma.locationPoint.findUniqueOrThrow({ where: { id: p.id } })).incidentId).toBe(incident.id);
  });
});

describe("delivery audit survives guardian deletion", () => {
  it("keeps the Notification row with the guardian's name", async () => {
    const { user, token } = await makeUser();
    const g = await makeGuardian(user.id, { linked: true, name: "Ravi" });
    const incident = await makeActiveIncident(user.id);
    await prisma.notification.create({ data: { incidentId: incident.id, guardianId: g.id, guardianName: g.name, status: "SENT" } });
    expect((await request(app).delete(`/api/guardians/${g.id}`).set("Authorization", `Bearer ${token}`)).status).toBe(204);

    const { token: rt } = await makeUser({ role: "RESPONDER" });
    const detail = await request(app).get(`/api/responder/incidents/${incident.id}`).set("Authorization", `Bearer ${rt}`);
    expect(detail.status).toBe(200);
    expect(detail.body.notifications).toHaveLength(1);
    expect(detail.body.notifications[0].guardianName).toBe("Ravi");
    expect(detail.body.notifications[0].guardianId).toBe("");
  });
});

describe("responder list · noGuardianReachable", () => {
  it("is true only with a NO_GUARDIAN_REACHABLE event and nothing delivered", async () => {
    const { user } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    const { token: rt } = await makeUser({ role: "RESPONDER" });
    const flag = async () => {
      const res = await request(app).get("/api/responder/incidents?scope=open").set("Authorization", `Bearer ${rt}`);
      return res.body.find((i: { id: string }) => i.id === incident.id).noGuardianReachable;
    };
    expect(await flag()).toBe(false);
    await prisma.incidentEvent.create({ data: { incidentId: incident.id, type: "NO_GUARDIAN_REACHABLE", actor: "SYSTEM" } });
    expect(await flag()).toBe(true);
  });
});

describe("deep health", () => {
  it("reports DB, Telegram and job liveness", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, db: "up", jobs: { running: false, ok: true } });
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("web refresh with the in-memory bearer fallback", () => {
  it("re-issues the cookie and omits the token when X-SafeTrack-Client: web is sent", async () => {
    const { token } = await makeUser({ role: "RESPONDER" });
    const res = await request(app)
      .post("/api/auth/refresh")
      .set("Authorization", `Bearer ${token}`)
      .set("X-SafeTrack-Client", "web");
    expect(res.status).toBe(200);
    expect(res.body.token).toBeUndefined();
    expect(cookieOf(res)).toMatch(/HttpOnly/i);
  });
});
