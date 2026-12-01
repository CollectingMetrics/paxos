import { describe, expect, it, jest } from "@jest/globals";

jest.mock("../db/kv", () => ({
  kv: {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  },
}));

import { jwtExpiryMs } from "../lib/jwt";
import { createMockToken, standaloneAdapter } from "./standaloneAdapter";

describe("standaloneAdapter", () => {
  it("creates a mock JWT token that is valid and not expired", () => {
    const token = createMockToken("user-123");
    expect(token).toContain(".");
    const expiry = jwtExpiryMs(token);
    expect(expiry).not.toBeNull();
    // Expiry should be roughly 1 year in the future
    const now = Date.now();
    expect(expiry!).toBeGreaterThan(now + 300 * 24 * 3600 * 1000);
  });

  it("registers a standalone mock user session", async () => {
    const user = await standaloneAdapter.register({ name: "Katie Test", phone: "9000000101" });
    expect(user.id).toMatch(/^standalone-user-/);
    expect(user.name).toBe("Katie Test");
    expect(user.phone).toBe("+919000000101");
    expect(user.role).toBe("USER");
  });

  it("logs in a standalone mock user with phone formatting", async () => {
    const user = await standaloneAdapter.login("9000000101");
    expect(user.name).toBe("Katie");
    expect(user.phone).toBe("+919000000101");
    expect(user.role).toBe("USER");
  });

  it("creates, reissues, and deletes standalone guardians", () => {
    const guardian = standaloneAdapter.createGuardian({ name: "Amma", phone: "9876543210" });
    expect(guardian.name).toBe("Amma");
    expect(guardian.linked).toBe(true);
    expect(guardian.telegramLink).toContain("https://t.me/SafeTrackAlertBot");

    const reissued = standaloneAdapter.reissueLink(guardian.id);
    expect(reissued.telegramLink).toContain("https://t.me/SafeTrackAlertBot");

    const testAlert = standaloneAdapter.sendTestAlert();
    expect(testAlert.sent).toBe(true);

    standaloneAdapter.deleteGuardian(guardian.id);
  });

  it("provides reachable latency diagnostics for UI checks", () => {
    const reachability = standaloneAdapter.getReachability();
    expect(reachability.ok).toBe(true);
    expect(reachability.latencyMs).toBe(12);
  });
});
