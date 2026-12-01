import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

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
const { createIncidentShare, endIncidentShare, incidentShareUrl } = await import("../src/modules/incidents/incidentShare.js");
const { changeStatus } = await import("../src/modules/incidents/service.js");
const { fixAge, sosAlert } = await import("../src/modules/notify/messages.js");
const { cleanup, expiredToken, makeActiveIncident, makeUser } = await import("./helpers.js");

afterAll(cleanup);
beforeEach(() => {
  emits.length = 0;
});
const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe("POST /api/incidents fixAt", () => {
  it("uses fixAt (not triggeredAt) as the fix time, and never moves lastPosition backwards", async () => {
    const { user, token } = await makeUser();
    const fixAt = minsAgo(3);
    const res = await request(app)
      .post("/api/incidents")
      .set(auth(token))
      .send({ id: randomUUID(), lat: 12.97, lng: 77.59, accuracy: 15, battery: 42, fixAt: fixAt.toISOString(), triggeredAt: new Date().toISOString() });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty("dispatchedAt", null); // field on IncidentDTO
    let u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.lastAt?.toISOString()).toBe(fixAt.toISOString());
    expect(u.lastBattery).toBe(42);

    // A fold carrying an OLDER fix leaves the newer position alone.
    const again = await request(app)
      .post("/api/incidents")
      .set(auth(token))
      .send({ id: randomUUID(), lat: 1, lng: 1, fixAt: minsAgo(30).toISOString(), triggeredAt: new Date().toISOString() });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(res.body.id);
    u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.lastLat).toBe(12.97);
  });

  it("a fix without fixAt is never stamped as 'now'", async () => {
    const { user, token } = await makeUser();
    await request(app)
      .post("/api/incidents")
      .set(auth(token))
      .send({ id: randomUUID(), lat: 12.97, lng: 77.59, triggeredAt: new Date().toISOString() })
      .expect(201);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.lastAt).toBeNull();
  });

  it("alert text shows the fix age, or 'Location pending'", () => {
    const now = new Date("2026-10-07T12:00:00Z");
    const text = sosAlert("Asha", "https://x/t/abc", { lat: 1, lng: 2, accuracy: 9, at: new Date("2026-10-07T11:48:00Z") }, 50, "+91", now);
    expect(text).toContain("12 min ago");
    expect(text).toContain("https://www.google.com/maps/search/?api=1&query=1.000000,2.000000");
    expect(sosAlert("Asha", null, null, null, "+91", now)).toContain("Location pending");
    expect(sosAlert("Asha", null, null, null, "+91", now)).not.toContain("google.com/maps");
    expect(fixAge(new Date(now.getTime() - 20_000), now)).toBe("just now");
  });
});

describe("GET /api/public/track/:token", () => {
  it("unknown token → 404", async () => {
    await request(app).get("/api/public/track/this-token-does-not-exist-123").expect(404);
  });

  it("incident share: event allowlist, no responder names/notes, contact for the Call button; resolved → 410", async () => {
    const { user } = await makeUser({ name: "Asha Rao" });
    const incident = await makeActiveIncident(user.id);
    const url = await createIncidentShare(incident.id, user.id);
    const token = url.split("/t/")[1]!;
    await prisma.incidentEvent.createMany({
      data: [
        { incidentId: incident.id, type: "NOTIFIED", actor: "SYSTEM", note: "Telegram → Mom" },
        { incidentId: incident.id, type: "NOTE", actor: "RESPONDER:Officer Dave", note: "suspect nearby" },
        { incidentId: incident.id, type: "NO_GUARDIAN_REACHABLE", actor: "SYSTEM", note: "x" },
      ],
    });
    await changeStatus(incident.id, "ack", { actor: "RESPONDER:Officer Dave", responder: { id: randomUUID(), name: "Officer Dave" } });

    const live = await request(app).get(`/api/public/track/${token}`).expect(200);
    expect(live.body.contact).toEqual({ firstName: "Asha", phone: user.phone });
    const types = live.body.incident.events.map((e: { type: string }) => e.type);
    expect(types).toEqual(["ACTIVATED", "ACKNOWLEDGED"]);
    expect(JSON.stringify(live.body)).not.toMatch(/Officer Dave|suspect|Mom/);

    await changeStatus(incident.id, "resolve", { actor: "RESPONDER:Officer Dave", outcome: "ASSISTED" });
    const ended = await request(app).get(`/api/public/track/${token}`).expect(410);
    expect(ended.body).toMatchObject({ ended: true, reason: "RESOLVED", outcome: "ASSISTED" });
    expect(typeof ended.body.endedAt).toBe("string");
    // First name only on the ended body, never the phone or surname.
    expect(typeof ended.body.firstName).toBe("string");
    expect(ended.body.firstName).not.toContain(" ");
    expect(ended.body).not.toHaveProperty("phone");
  });

  it("personal share: no stale position, no contact, ?since= returns only newer points, ended → 410 EXPIRED", async () => {
    const { user, token } = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { lastLat: 1, lastLng: 1, lastAt: minsAgo(120) } });
    const share = await request(app).post("/api/shares").set(auth(token)).send({ minutes: 30 }).expect(201);
    const t = share.body.url.split("/t/")[1];
    let res = await request(app).get(`/api/public/track/${t}`).expect(200);
    expect(res.body.position).toBeNull(); // "home, 2 h ago" is not shown
    expect(res.body).not.toHaveProperty("contact");

    // Points must be newer than the share itself to be shown at all.
    const p1 = new Date().toISOString();
    const p2 = new Date(Date.now() + 1000).toISOString();
    await request(app)
      .post("/api/locations")
      .set(auth(token))
      .send({ points: [{ id: randomUUID(), lat: 2, lng: 2, recordedAt: p1 }, { id: randomUUID(), lat: 3, lng: 3, recordedAt: p2 }] })
      .expect(200);
    res = await request(app).get(`/api/public/track/${t}`).expect(200);
    expect(res.body.position).toMatchObject({ lat: 3, lng: 3 });
    expect(res.body.trail).toHaveLength(2);
    res = await request(app).get(`/api/public/track/${t}`).query({ since: p1 }).expect(200);
    expect(res.body.trail.map((p: { lat: number }) => p.lat)).toEqual([3]);

    await request(app).delete(`/api/shares/${share.body.id}`).set(auth(token)).expect(204);
    res = await request(app).get(`/api/public/track/${t}`).expect(410);
    expect(res.body).toMatchObject({ ended: true, reason: "EXPIRED" });
  });
});

describe("incident:update payload", () => {
  it("carries id, status, event and lastEvent; the share room gets only public-safe events", async () => {
    const { user } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    await createIncidentShare(incident.id, user.id);
    await changeStatus(incident.id, "ack", { actor: "RESPONDER:Officer Dave" });
    const updates = emits.filter((e) => e.event === "incident:update");
    const priv = updates.find((e) => e.rooms.includes("responders"))!.payload as Record<string, { type: string; actor: string }>;
    expect(priv).toMatchObject({ id: incident.id, status: "ACKNOWLEDGED" });
    expect(priv.lastEvent).toEqual(priv.event);
    const pub = updates.find((e) => e.rooms.some((r) => r.startsWith("share:")))!.payload as typeof priv;
    expect(pub.lastEvent!.actor).toBe("RESPONDER");
  });
});

describe("session", () => {
  it("refresh: valid → fresh token; expired → TOKEN_EXPIRED; tokenVersion bump → TOKEN_REVOKED; none → UNAUTHORIZED", async () => {
    const { user, token } = await makeUser();
    const r = await request(app).post("/api/auth/refresh").set(auth(token)).expect(200);
    expect(r.body.user.id).toBe(user.id);
    await request(app).get("/api/auth/me").set(auth(r.body.token)).expect(200);

    const exp = await request(app).post("/api/auth/refresh").set(auth(await expiredToken(user))).expect(401);
    expect(exp.body.error.code).toBe("TOKEN_EXPIRED");

    await prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
    const rev = await request(app).get("/api/guardians").set(auth(token)).expect(401);
    expect(rev.body.error.code).toBe("TOKEN_REVOKED");

    const none = await request(app).get("/api/guardians").expect(401);
    expect(none.body.error.code).toBe("UNAUTHORIZED");
  });

  it("role comes from the DB, not the token", async () => {
    const { user } = await makeUser(); // a USER
    const { signJwt } = await import("../src/lib/tokens.js");
    const forged = await signJwt({ id: user.id, role: "RESPONDER", name: "x" }); // stale/forged role claim
    await request(app).get("/api/responder/incidents").set(auth(forged)).expect(403);
  });
});

describe("RETRIGGERED", () => {
  it("a new SOS on an incident open for > 10 min writes one RETRIGGERED event and re-alerts", async () => {
    const { user, token } = await makeUser();
    const old = await makeActiveIncident(user.id, { triggeredAt: minsAgo(15) });
    const send = () =>
      request(app).post("/api/incidents").set(auth(token)).send({ id: randomUUID(), lat: null, lng: null, triggeredAt: new Date().toISOString() });
    expect((await send().expect(200)).body.id).toBe(old.id);
    await send().expect(200);
    expect(await prisma.incidentEvent.count({ where: { incidentId: old.id, type: "RETRIGGERED" } })).toBe(1);
    expect(emits.some((e) => e.event === "incident:update" && (e.payload as { event: { type: string } }).event.type === "RETRIGGERED")).toBe(true);
  });
});

describe("no location fan-out to responders during the grace window", () => {
  it("PENDING incident points go to shares only", async () => {
    const { token } = await makeUser();
    await request(app)
      .post("/api/incidents")
      .set(auth(token))
      .send({ id: randomUUID(), lat: null, lng: null, triggeredAt: new Date().toISOString() })
      .expect(201);
    emits.length = 0;
    await request(app)
      .post("/api/locations")
      .set(auth(token))
      .send({ points: [{ id: randomUUID(), lat: 5, lng: 5, recordedAt: new Date().toISOString() }] })
      .expect(200);
    const loc = emits.filter((e) => e.event === "location");
    expect(loc.every((e) => !e.rooms.includes("responders"))).toBe(true);
  });
});

describe("incident live link survives a restart", () => {
  it("the same URL is rebuilt from the DB (sealed token), and is wiped when the share ends", async () => {
    const { user } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    const url = await createIncidentShare(incident.id, user.id);
    expect(await incidentShareUrl(incident.id, user.id)).toBe(url); // no in-memory cache exists any more
    await endIncidentShare(incident.id);
    const share = await prisma.shareSession.findUniqueOrThrow({ where: { incidentId: incident.id } });
    expect(share.tokenEnc).toBeNull();
  });
});
