import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { signJwt } from "../src/lib/tokens.js";
import { runEscalationJob } from "../src/modules/incidents/jobs.js";
import { afterAll } from "vitest";
import { cleanup, makeUser } from "./helpers.js";

afterAll(cleanup);

describe("Responder API & Escalation Job", () => {
  const app = createApp();

  it("rejects unauthenticated requests with 401", async () => {
    const res = await request(app).get("/api/responder/incidents");
    expect(res.status).toBe(401);
  });

  it("rejects non-responder roles with 403", async () => {
    // Tokens are checked against a real user row (tv), so a forged id would be 401 TOKEN_REVOKED.
    const { token: userToken } = await makeUser();
    const res = await request(app)
      .get("/api/responder/incidents")
      .set("Authorization", `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });

  it("allows RESPONDER role and performs full incident lifecycle", async () => {
    // 1. Setup responder & victim user in DB
    const responderUser = await prisma.user.upsert({
      where: { email: "responder-test@safetrack.org" },
      update: {},
      create: {
        name: "Officer Dave",
        phone: "+919999988888",
        email: "responder-test@safetrack.org",
        passwordHash: "dummyhash",
        role: "RESPONDER",
      },
    });

    const victim = await prisma.user.create({
      data: {
        name: "Aanya Sharma",
        phone: `+9199${Math.floor(10000000 + Math.random() * 90000000)}`,
        passwordHash: "dummyhash",
        role: "USER",
      },
    });

    const responderToken = await signJwt({ id: responderUser.id, role: "RESPONDER", name: responderUser.name });

    // 2. Create an ACTIVE incident for victim
    const incident = await prisma.incident.create({
      data: {
        id: crypto.randomUUID(),
        userId: victim.id,
        status: "ACTIVE",
        trigger: "APP_BUTTON",
        triggeredAt: new Date(),
        graceUntil: new Date(),
        activatedAt: new Date(),
        startLat: 12.9716,
        startLng: 77.5946,
      },
    });

    // 3. List open incidents
    const listRes = await request(app)
      .get("/api/responder/incidents?scope=open")
      .set("Authorization", `Bearer ${responderToken}`);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body)).toBe(true);
    const found = listRes.body.find((i: { id: string }) => i.id === incident.id);
    expect(found).toBeDefined();
    expect(found.user.name).toBe("Aanya Sharma");

    // 4. Incident Detail
    const detailRes = await request(app)
      .get(`/api/responder/incidents/${incident.id}`)
      .set("Authorization", `Bearer ${responderToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.id).toBe(incident.id);
    expect(detailRes.body.status).toBe("ACTIVE");

    // 5. Acknowledge incident
    const ackRes = await request(app)
      .post(`/api/responder/incidents/${incident.id}/ack`)
      .set("Authorization", `Bearer ${responderToken}`);
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.status).toBe("ACKNOWLEDGED");

    // 6. En Route
    const enrouteRes = await request(app)
      .post(`/api/responder/incidents/${incident.id}/enroute`)
      .set("Authorization", `Bearer ${responderToken}`);
    expect(enrouteRes.status).toBe(200);
    expect(enrouteRes.body.status).toBe("EN_ROUTE");

    // 7. Add Note
    const noteRes = await request(app)
      .post(`/api/responder/incidents/${incident.id}/note`)
      .set("Authorization", `Bearer ${responderToken}`)
      .send({ text: "Patrol car 4 approaching location" });
    expect(noteRes.status).toBe(200);
    const hasNote = noteRes.body.events.some((e: { note: string }) => e.note === "Patrol car 4 approaching location");
    expect(hasNote).toBe(true);

    // 8. Resolve incident
    const resolveRes = await request(app)
      .post(`/api/responder/incidents/${incident.id}/resolve`)
      .set("Authorization", `Bearer ${responderToken}`)
      .send({ outcome: "SAFE", note: "Victim reached home safely" });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.status).toBe("RESOLVED");
    expect(resolveRes.body.outcome).toBe("SAFE");

    // 9. Clean up created test data
    await prisma.incidentEvent.deleteMany({ where: { incidentId: incident.id } });
    await prisma.incident.delete({ where: { id: incident.id } });
    await prisma.user.delete({ where: { id: victim.id } });
  });

  it("escalation job detects and escalates unacknowledged active incidents older than 2 minutes", async () => {
    const victim = await prisma.user.create({
      data: {
        name: "Test Escalate User",
        phone: `+9198${Math.floor(10000000 + Math.random() * 90000000)}`,
        passwordHash: "dummyhash",
        role: "USER",
      },
    });

    // Create incident activated 3 minutes ago
    const threeMinAgo = new Date(Date.now() - 3 * 60 * 1000);
    const oldIncident = await prisma.incident.create({
      data: {
        id: crypto.randomUUID(),
        userId: victim.id,
        status: "ACTIVE",
        trigger: "APP_BUTTON",
        triggeredAt: threeMinAgo,
        graceUntil: threeMinAgo,
        activatedAt: threeMinAgo,
      },
    });

    // Run escalation job
    await runEscalationJob();

    // Verify ESCALATED event was created
    const events = await prisma.incidentEvent.findMany({
      where: { incidentId: oldIncident.id, type: "ESCALATED" },
    });
    expect(events.length).toBe(1);
    expect(events[0]?.actor).toBe("SYSTEM");

    // Clean up
    await prisma.incidentEvent.deleteMany({ where: { incidentId: oldIncident.id } });
    await prisma.incident.delete({ where: { id: oldIncident.id } });
    await prisma.user.delete({ where: { id: victim.id } });
  });
});
