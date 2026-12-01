// Guardians store and offline cache tests.
import { describe, expect, it, jest } from "@jest/globals";
import type { GuardianDTO } from "../api/types";

jest.mock("../db/kv", () => ({
  kv: {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  },
}));

import { useGuardians } from "../store/guardians";

describe("Guardians Store", () => {
  const g1: GuardianDTO = {
    id: "g-1",
    name: "Amma",
    phone: "+919876543210",
    linked: false,
    telegramLink: "https://t.me/bot?start=token1",
    createdAt: new Date().toISOString(),
  };

  const g2: GuardianDTO = {
    id: "g-2",
    name: "Appa",
    phone: "+919876543211",
    linked: true,
    telegramLink: null,
    createdAt: new Date().toISOString(),
  };

  it("sets guardians list", () => {
    useGuardians.getState().setGuardians([g1]);
    expect(useGuardians.getState().guardians.length).toBe(1);
    expect(useGuardians.getState().guardians[0].name).toBe("Amma");
  });

  it("upserts and updates guardian", () => {
    useGuardians.getState().upsertGuardian(g2);
    expect(useGuardians.getState().guardians.length).toBe(2);

    const updatedG1: GuardianDTO = { ...g1, linked: true };
    useGuardians.getState().upsertGuardian(updatedG1);
    expect(useGuardians.getState().guardians.length).toBe(2);
    expect(useGuardians.getState().guardians.find((g) => g.id === "g-1")?.linked).toBe(true);
  });

  it("removes guardian by id", () => {
    useGuardians.getState().removeGuardian("g-1");
    expect(useGuardians.getState().guardians.length).toBe(1);
    expect(useGuardians.getState().guardians[0].id).toBe("g-2");
  });
});
