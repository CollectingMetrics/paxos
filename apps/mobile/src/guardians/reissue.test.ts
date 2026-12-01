// POST /api/guardians/:id/link re-issues a single-use link and the store picks up the new link + expiry.
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { GuardianDTO } from "../api/types";

const mockRequest = jest.fn<(method: string, path: string) => Promise<unknown>>();
jest.mock("../api/client", () => ({ request: (m: string, p: string) => mockRequest(m, p) }));
jest.mock("../db/kv", () => ({ kv: { get: jest.fn(), set: jest.fn(), del: jest.fn() } }));

import { useGuardians } from "../store/guardians";
import { reissueLink } from "./service";

const base: GuardianDTO = {
  id: "g-1",
  name: "Amma",
  phone: null,
  linked: false,
  telegramLink: "https://t.me/bot?start=old",
  createdAt: "2026-10-01T00:00:00.000Z",
  telegramName: null,
  linkedAt: null,
  linkExpiresAt: "2026-10-01T12:00:00.000Z",
};

describe("reissueLink", () => {
  beforeEach(() => {
    mockRequest.mockReset();
    useGuardians.getState().setGuardians([base]);
  });

  it("posts to /guardians/:id/link and upserts the fresh link", async () => {
    const fresh = { ...base, telegramLink: "https://t.me/bot?start=new", linkExpiresAt: "2026-10-09T12:00:00.000Z" };
    mockRequest.mockResolvedValueOnce(fresh);
    const out = await reissueLink("g-1");
    expect(mockRequest).toHaveBeenCalledWith("POST", "/guardians/g-1/link");
    expect(out.telegramLink).toBe(fresh.telegramLink);
    expect(useGuardians.getState().guardians[0].linkExpiresAt).toBe(fresh.linkExpiresAt);
  });

  it("throws a normalised error and leaves the store alone on failure", async () => {
    mockRequest.mockRejectedValueOnce(new Error("boom"));
    await expect(reissueLink("g-1")).rejects.toBeTruthy();
    expect(useGuardians.getState().guardians[0].telegramLink).toBe(base.telegramLink);
  });
});
