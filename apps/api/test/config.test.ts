import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/env.js";
import { redactUrl, safeErr } from "../src/lib/logger.js";

const GOOD_SECRET = "9f2c4a7e1b3d5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8"; // gitleaks:allow (made-up test value, not a real secret)
const prod = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://u:p@db/x",
  JWT_SECRET: GOOD_SECRET,
  PUBLIC_URL: "https://safetrack.onrender.com",
  TELEGRAM_BOT_TOKEN: "123:abc",
  TELEGRAM_BOT_USERNAME: "safetrack_bot",
  SEED_RESPONDER_PASSWORD: "a-long-unique-passphrase",
};
const failsOn = (src: Record<string, string | undefined>) => {
  const r = parseEnv(src);
  return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
};

describe("production env refuses dev defaults", () => {
  it("accepts a complete production env", () => {
    expect(failsOn(prod)).toEqual([]);
  });
  it("PUBLIC_URL is required and must be https", () => {
    expect(failsOn({ ...prod, PUBLIC_URL: undefined })).toContain("PUBLIC_URL");
    expect(failsOn({ ...prod, PUBLIC_URL: "http://safetrack.example" })).toContain("PUBLIC_URL");
  });
  it("responder password: required, ≥ 12, never the public default", () => {
    expect(failsOn({ ...prod, SEED_RESPONDER_PASSWORD: undefined })).toContain("SEED_RESPONDER_PASSWORD");
    expect(failsOn({ ...prod, SEED_RESPONDER_PASSWORD: "Responder@123" })).toContain("SEED_RESPONDER_PASSWORD");
    expect(failsOn({ ...prod, SEED_RESPONDER_PASSWORD: "short-pw" })).toContain("SEED_RESPONDER_PASSWORD");
  });
  it("Telegram bot token + username are required", () => {
    expect(failsOn({ ...prod, TELEGRAM_BOT_TOKEN: "" })).toContain("TELEGRAM_BOT_TOKEN");
    expect(failsOn({ ...prod, TELEGRAM_BOT_USERNAME: undefined })).toContain("TELEGRAM_BOT_USERNAME");
  });
  it("the .env.example placeholder JWT secret is rejected everywhere; low entropy in production", () => {
    expect(failsOn({ ...prod, JWT_SECRET: "change-me-run-openssl-rand-hex-32" })).toContain("JWT_SECRET");
    expect(failsOn({ ...prod, NODE_ENV: "development", JWT_SECRET: "change-me-run-openssl-rand-hex-32" })).toContain("JWT_SECRET");
    expect(failsOn({ ...prod, JWT_SECRET: "a".repeat(64) })).toContain("JWT_SECRET");
  });
  it("development keeps working with defaults", () => {
    const r = parseEnv({ DATABASE_URL: "postgresql://x", JWT_SECRET: GOOD_SECRET });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.PUBLIC_URL).toBe("http://localhost:3000");
  });
});

describe("log hygiene", () => {
  it("live-link tokens never reach access logs", () => {
    expect(redactUrl("/api/public/track/AbC_123-xyzTOKENtoken?since=2026-01-01T00:00:00Z")).toBe(
      "/api/public/track/[redacted]?since=2026-01-01T00:00:00Z",
    );
    expect(redactUrl("/api/incidents")).toBe("/api/incidents");
  });
  it("Prisma/driver error messages (which echo query args) are not logged", () => {
    class PrismaClientKnownRequestError extends Error {
      code = "P2002";
    }
    const out = safeErr(new PrismaClientKnownRequestError("Unique constraint failed: phone +919876543210"));
    expect(out).toMatchObject({ type: "PrismaClientKnownRequestError", code: "P2002" });
    expect(JSON.stringify(out)).not.toContain("9876543210");
  });
});
