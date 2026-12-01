import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Telegram is mocked. `beforeSend` lets a test act in the gap between the status check and the send.
const sent: { chatId: string; text: string }[] = [];
const hooks: { beforeSend: (() => Promise<void>) | null } = { beforeSend: null };
vi.mock("../src/modules/notify/telegram.js", async (orig) => ({
  ...(await orig<typeof import("../src/modules/notify/telegram.js")>()),
  sendTelegram: vi.fn(async (chatId: string, text: string) => {
    const hook = hooks.beforeSend;
    hooks.beforeSend = null;
    if (hook) await hook();
    sent.push({ chatId, text });
    return { ok: true as const };
  }),
}));

const { prisma } = await import("../src/db.js");
const { changeStatus } = await import("../src/modules/incidents/service.js");
const { closeInterruptedDispatches, ensureDispatched } = await import("../src/modules/notify/dispatcher.js");
const { DISPATCH_LEASE_MS } = await import("../src/modules/notify/dispatcher.js");
const { cleanup, makeActiveIncident, makeGuardian, makeUser } = await import("./helpers.js");

afterAll(cleanup);
beforeEach(() => {
  sent.length = 0;
  hooks.beforeSend = null;
});

const flush = () => new Promise((r) => setTimeout(r, 50)); // status texts are sent fire-and-forget

/** Found by the SOS lifecycle model (sos-model.test.ts): the last thing a guardian reads must never be a stale SOS. */
describe("a guardian is never left with a stale SOS", () => {
  it("'I'm safe' landing while the alert is being sent: the guardian gets the closing message after the alert", async () => {
    const { user } = await makeUser({ name: "Asha" });
    const g = await makeGuardian(user.id, { linked: true });
    const incident = await makeActiveIncident(user.id);
    hooks.beforeSend = async () => {
      await changeStatus(incident.id, "userSafe", { actor: "USER" });
      await flush();
    };
    await ensureDispatched(incident.id);
    await flush();
    const toGuardian = sent.filter((m) => m.chatId === g.telegramChatId).map((m) => m.text);
    expect(toGuardian.some((t) => t.includes("SOS"))).toBe(true);
    expect(toGuardian.at(-1)).toMatch(/resolved/i);
  });

  it("after a restart, a closed incident whose dispatch was cut off gets the closing message once", async () => {
    const { user } = await makeUser({ name: "Meera" });
    const g = await makeGuardian(user.id, { linked: true });
    const incident = await makeActiveIncident(user.id);
    // State a crash mid-dispatch leaves behind: claimed, never finished, and the user is safe since.
    await prisma.incident.update({
      where: { id: incident.id },
      data: { status: "RESOLVED", outcome: "SAFE", resolvedAt: new Date(), dispatchClaimedAt: new Date(Date.now() - DISPATCH_LEASE_MS - 1000) },
    });
    await closeInterruptedDispatches();
    await closeInterruptedDispatches(); // a second sweep must not repeat it
    const toGuardian = sent.filter((m) => m.chatId === g.telegramChatId);
    expect(toGuardian).toHaveLength(1);
    expect(toGuardian[0]!.text).toMatch(/resolved/i);
    expect((await prisma.incident.findUnique({ where: { id: incident.id } }))!.dispatchClaimedAt).toBeNull();
  });

  it("a dispatch still in progress (fresh lease) is left alone", async () => {
    const { user } = await makeUser();
    await makeGuardian(user.id, { linked: true });
    const incident = await makeActiveIncident(user.id);
    await prisma.incident.update({ where: { id: incident.id }, data: { status: "RESOLVED", outcome: "SAFE", resolvedAt: new Date(), dispatchClaimedAt: new Date() } });
    await closeInterruptedDispatches();
    expect(sent).toHaveLength(0);
  });
});
