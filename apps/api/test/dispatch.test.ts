import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Telegram is mocked (no token in dev, and tests must never message real chats).
const sent: { chatId: string; text: string }[] = [];
vi.mock("../src/modules/notify/telegram.js", async (orig) => ({
  ...(await orig<typeof import("../src/modules/notify/telegram.js")>()),
  sendTelegram: vi.fn(async (chatId: string, text: string) => {
    sent.push({ chatId, text });
    return { ok: true as const };
  }),
}));

// Fault injection for "throw inside share creation".
const fault = { shareFailures: 0 };
vi.mock("../src/modules/incidents/incidentShare.js", async (orig) => {
  const real = await orig<typeof import("../src/modules/incidents/incidentShare.js")>();
  return {
    ...real,
    incidentShareUrl: async (incidentId: string, userId: string) => {
      if (fault.shareFailures > 0) {
        fault.shareFailures--;
        throw new Error("injected DB blip while creating the share");
      }
      return real.incidentShareUrl(incidentId, userId);
    },
  };
});

const { prisma } = await import("../src/db.js");
const { changeStatus } = await import("../src/modules/incidents/service.js");
const { drainIncidentJobs, runGraceJob, runRecoverySweep } = await import("../src/modules/incidents/jobs.js");
const { ensureDispatched } = await import("../src/modules/notify/dispatcher.js");
const { cleanup, makeActiveIncident, makeGuardian, makeUser } = await import("./helpers.js");

afterAll(cleanup);
beforeEach(() => {
  sent.length = 0;
  fault.shareFailures = 0;
});

const eventsOf = async (incidentId: string, type: string) => prisma.incidentEvent.count({ where: { incidentId, type } });

describe("durable dispatch", () => {
  it("a throw inside share creation after activation → the incident is still dispatched by the sweep", async () => {
    const { user } = await makeUser();
    const g = await makeGuardian(user.id, { linked: true });
    const past = new Date(Date.now() - 6000);
    const incident = await prisma.incident.create({
      data: { id: randomUUID(), userId: user.id, triggeredAt: past, graceUntil: new Date(past.getTime() + 5000) },
    });

    fault.shareFailures = 1;
    await runGraceJob(); // activates; the follow-up dispatch hits the injected failure
    await drainIncidentJobs();
    let row = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(row.status).toBe("ACTIVE");
    expect(await eventsOf(incident.id, "ACTIVATED")).toBe(1); // written atomically with the status change

    await runRecoverySweep(); // the continuous sweep recovers it
    row = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(row.dispatchedAt).not.toBeNull();
    expect(await eventsOf(incident.id, "DISPATCHED")).toBe(1);
    expect(await prisma.notification.count({ where: { incidentId: incident.id, guardianId: g.id } })).toBe(1);
  });

  it("boot recovery: ACTIVE + ACTIVATED but never alerted → dispatched", async () => {
    const { user } = await makeUser();
    const g = await makeGuardian(user.id, { linked: true });
    const incident = await makeActiveIncident(user.id);
    await runRecoverySweep();
    const row = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(row.dispatchedAt).not.toBeNull();
    const n = await prisma.notification.findFirstOrThrow({ where: { incidentId: incident.id, guardianId: g.id } });
    expect(n.status).toBe("SENT");
    // Alert text carries the location state, the live link survives (sealed token).
    const alert = sent.find((s) => s.chatId === g.telegramChatId)!;
    expect(alert.text).toMatch(/Location pending/);
    expect(alert.text).toMatch(/\/t\/[A-Za-z0-9_-]{20,}/);
  });

  it("dispatch is idempotent per guardian: calling it again never re-alerts", async () => {
    const { user } = await makeUser();
    const g = await makeGuardian(user.id, { linked: true });
    const incident = await makeActiveIncident(user.id);
    expect(await ensureDispatched(incident.id)).toBe("dispatched");
    expect(await ensureDispatched(incident.id)).toBe("not-live"); // already dispatched
    await prisma.incident.update({ where: { id: incident.id }, data: { dispatchedAt: null } }); // simulate a lost marker
    expect(await ensureDispatched(incident.id)).toBe("dispatched");
    expect(sent.filter((s) => s.chatId === g.telegramChatId)).toHaveLength(1);
    expect(await prisma.notification.count({ where: { incidentId: incident.id } })).toBe(1);
  });

  it("zero linked guardians → NO_GUARDIAN_REACHABLE event", async () => {
    const { user } = await makeUser();
    await makeGuardian(user.id, { linked: false });
    const incident = await makeActiveIncident(user.id);
    await ensureDispatched(incident.id);
    expect(await eventsOf(incident.id, "NO_GUARDIAN_REACHABLE")).toBe(1);
    expect(await eventsOf(incident.id, "DISPATCHED")).toBe(1);
  });

  it("a cancelled incident is never dispatched", async () => {
    const { user } = await makeUser();
    await makeGuardian(user.id, { linked: true });
    const incident = await makeActiveIncident(user.id);
    await changeStatus(incident.id, "userSafe", { actor: "USER", ownerId: user.id });
    expect(await ensureDispatched(incident.id)).toBe("not-live");
    expect(sent.filter((s) => /needs help/.test(s.text))).toHaveLength(0); // only the "resolved: SAFE" update
  });
});

describe("transactional changeStatus", () => {
  it("if the IncidentEvent insert fails, the status change rolls back", async () => {
    const { user } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    const original = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, "$transaction").mockImplementationOnce(((fn: (tx: unknown) => Promise<unknown>) =>
      original(async (tx) =>
        fn(
          new Proxy(tx, {
            get: (t, k) =>
              k === "incidentEvent"
                ? {
                    create: async () => {
                      throw new Error("injected event insert failure");
                    },
                  }
                : Reflect.get(t, k),
          }),
        ),
      )) as never);
    await expect(changeStatus(incident.id, "ack", { actor: "RESPONDER:Test" })).rejects.toThrow(/injected/);
    spy.mockRestore();
    const row = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(row.status).toBe("ACTIVE");
    expect(await eventsOf(incident.id, "ACKNOWLEDGED")).toBe(0);
  });
});
