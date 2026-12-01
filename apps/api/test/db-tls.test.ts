import { describe, expect, it } from "vitest";
import { dbTls } from "../src/lib/dbTls.js";

const CA = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";

describe("database TLS", () => {
  it("uses no TLS for a local database", () => {
    const t = dbTls("postgresql://u:p@localhost:5432/safetrack");
    expect(t.mode).toBe("off");
    expect(t.ssl).toBeUndefined();
  });

  it("verifies the server certificate when a CA is configured", () => {
    const t = dbTls("postgresql://u:p@aws-0.pooler.supabase.com:5432/postgres?sslmode=require", CA);
    expect(t.mode).toBe("verified");
    expect(t.ssl).toEqual({ ca: CA, rejectUnauthorized: true });
    expect(t.connectionString).not.toContain("sslmode");
  });

  it("accepts a CA pasted as one line with \\n escapes (how dashboards store env vars)", () => {
    const t = dbTls("postgresql://u:p@db.example.com/x", CA.replace(/\n/g, "\\n"));
    expect(t.ssl?.ca).toBe(CA);
  });

  it("still encrypts a cloud connection without a CA, but reports it as unverified", () => {
    const t = dbTls("postgresql://u:p@db.example.com/x");
    expect(t.mode).toBe("unverified");
    expect(t.ssl).toEqual({ rejectUnauthorized: false });
  });

  it("honours sslmode=disable and sslmode=require on any host", () => {
    expect(dbTls("postgresql://u:p@db.example.com/x?sslmode=disable").mode).toBe("off");
    expect(dbTls("postgresql://u:p@localhost/x?sslmode=require", CA).mode).toBe("verified");
  });
});
