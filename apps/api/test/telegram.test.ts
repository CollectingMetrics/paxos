import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import {
  __resetTelegramSupervisor,
  handleStart,
  START_REPLIES,
  superviseTelegramPolling,
  markTelegramPolling,
  telegramIssue,
  telegramState,
} from "../src/modules/notify/telegram.js";
import { cleanup, makeGuardian, makeUser } from "./helpers.js";

afterAll(cleanup);
const app = createApp();

describe("guardian link is single-use and expires", () => {
  it("first /start links; a replay from another chat is refused and does not take over", async () => {
    const { user } = await makeUser({ name: "Asha Rao" });
    const g = await makeGuardian(user.id);
    const first = await handleStart(g.linkToken, { id: "1001", name: "Mom" });
    expect(first.reply).toBe(START_REPLIES.linked("Asha Rao"));

    const replay = await handleStart(g.linkToken, { id: "6666", name: "Stranger" });
    expect(replay.reply).toBe(START_REPLIES.used);
    const row = await prisma.guardian.findUniqueOrThrow({ where: { id: g.id } });
    expect(row.telegramChatId).toBe("1001");
    expect(row.telegramName).toBe("Mom");
    expect(row.linkExpiresAt).toBeNull();

    // Same chat tapping again gets a friendly answer, still no change.
    expect((await handleStart(g.linkToken, { id: "1001", name: "Mom" })).reply).toBe(START_REPLIES.alreadyYou("Asha Rao"));
  });

  it("an expired link is refused", async () => {
    const { user } = await makeUser();
    const g = await makeGuardian(user.id);
    await prisma.guardian.update({ where: { id: g.id }, data: { linkExpiresAt: new Date(Date.now() - 1000) } });
    expect((await handleStart(g.linkToken, { id: "1", name: null })).reply).toBe(START_REPLIES.expired);
    expect((await prisma.guardian.findUniqueOrThrow({ where: { id: g.id } })).telegramChatId).toBeNull();
  });

  it("POST /api/guardians/:id/link re-issues; the new link moves alerts and tells the old chat", async () => {
    const { user, token } = await makeUser({ name: "Asha Rao" });
    const g = await makeGuardian(user.id);
    await handleStart(g.linkToken, { id: "2001", name: "Old Phone" });

    const res = await request(app).post(`/api/guardians/${g.id}/link`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: g.id, linked: true, telegramName: "Old Phone" });
    expect(typeof res.body.linkExpiresAt).toBe("string");
    expect(typeof res.body.linkedAt).toBe("string");

    const fresh = await prisma.guardian.findUniqueOrThrow({ where: { id: g.id } });
    expect(fresh.linkToken).not.toBe(g.linkToken);
    expect((await handleStart(g.linkToken, { id: "3001", name: "X" })).reply).toBe(START_REPLIES.invalid); // old token dead
    const relink = await handleStart(fresh.linkToken, { id: "3001", name: "New Phone" });
    expect(relink.reply).toBe(START_REPLIES.linked("Asha Rao"));
    expect(relink.notifyOld).toEqual({ chatId: "2001", text: START_REPLIES.replaced("Asha Rao") });

    const list = await request(app).get("/api/guardians").set("Authorization", `Bearer ${token}`);
    expect(list.body[0]).toMatchObject({ linked: true, telegramName: "New Phone", telegramLink: null, linkExpiresAt: null });
  });

  it("another user cannot re-issue my guardian's link", async () => {
    const { user } = await makeUser();
    const { token: other } = await makeUser();
    const g = await makeGuardian(user.id);
    const res = await request(app).post(`/api/guardians/${g.id}/link`).set("Authorization", `Bearer ${other}`);
    expect(res.status).toBe(404);
  });
});

describe("Telegram polling never crashes the API", () => {
  it("a rejected bot.start (401/409) is caught, reported as error, and retried with backoff", async () => {
    vi.useFakeTimers();
    __resetTelegramSupervisor();
    const rejections: unknown[] = [];
    const onRej = (r: unknown) => rejections.push(r);
    process.on("unhandledRejection", onRej);
    try {
      let calls = 0;
      const start = vi.fn(async () => {
        calls++;
        throw Object.assign(new Error("Call to 'getUpdates' failed! (409: Conflict)"), { error_code: 409 });
      });
      superviseTelegramPolling(start);
      await vi.advanceTimersByTimeAsync(0);
      expect(telegramState()).toBe("error");
      await vi.advanceTimersByTimeAsync(2000); // first backoff
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(0);
      expect(rejections).toEqual([]);
    } finally {
      __resetTelegramSupervisor();
      process.off("unhandledRejection", onRej);
      vi.useRealTimers();
    }
  });

  it("health reports the bot state", async () => {
    const res = await request(app).get("/api/health");
    expect(res.body).toHaveProperty("telegram");
  });

  it.each([
    [401, "invalid_token"],
    [404, "invalid_token"],
    [409, "conflict"],
    [undefined, "network"],
  ] as const)("a polling failure with code %s is reported as %s, and clears once polling works", async (code, issue) => {
    vi.useFakeTimers();
    __resetTelegramSupervisor();
    try {
      let fail = true;
      const start = vi.fn(async () => {
        if (fail) throw Object.assign(new Error("telegram failed"), { error_code: code });
        markTelegramPolling("safetrack_test_bot", "safetrack_test_bot");
        await new Promise(() => {}); // polling runs until stopped
      });
      superviseTelegramPolling(start);
      await vi.advanceTimersByTimeAsync(0);
      expect(telegramIssue()).toBe(issue);
      fail = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(telegramState()).toBe("polling");
      expect(telegramIssue()).toBeNull();
    } finally {
      __resetTelegramSupervisor();
      vi.useRealTimers();
    }
  });

  it("a token for a different bot than TELEGRAM_BOT_USERNAME is flagged: guardian links would point at the wrong bot", () => {
    __resetTelegramSupervisor();
    markTelegramPolling("other_bot", "safetrack_bot");
    expect(telegramIssue()).toBe("username_mismatch");
    markTelegramPolling("SafeTrack_Bot", "@safetrack_bot");
    expect(telegramIssue()).toBeNull();
    __resetTelegramSupervisor();
  });
});
