import express, { type Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { signJwt } from "../src/lib/tokens.js";
import { isRateLimiter, makeApiLimiter } from "../src/middleware/rateLimit.js";
import { createWindowCounter } from "../src/lib/windowCounter.js";
import { authRouter } from "../src/modules/auth/auth.routes.js";
import { guardiansRouter } from "../src/modules/guardians/guardians.routes.js";
import { incidentsRouter } from "../src/modules/incidents/incidents.routes.js";
import { responderRouter } from "../src/modules/responder/responder.routes.js";
import { locationsRouter, publicRouter, sharesRouter } from "../src/modules/tracking/tracking.routes.js";

function appWith(limit: number) {
  const app = express();
  app.set("trust proxy", 1);
  app.use("/api", makeApiLimiter(limit));
  app.all(/.*/, (_req, res) => res.status(200).json({ ok: true }));
  return app;
}

describe("global /api limiter", () => {
  it("answers 429 once a client passes the limit", async () => {
    const app = appWith(3);
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await request(app).get("/api/x").set("X-Forwarded-For", "203.0.113.1")).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  const tokenFor = (id: string) => signJwt({ id, role: "USER", name: "Test", tokenVersion: 0 });

  it("counts signed-in users per user, so people behind one carrier IP don't block each other", async () => {
    const app = appWith(2);
    const ip = "203.0.113.2";
    const a = await tokenFor("00000000-0000-4000-8000-00000000000a");
    const b = await tokenFor("00000000-0000-4000-8000-00000000000b");
    for (let i = 0; i < 2; i++) await request(app).get("/api/x").set("X-Forwarded-For", ip).set("Authorization", `Bearer ${a}`);
    expect((await request(app).get("/api/x").set("X-Forwarded-For", ip).set("Authorization", `Bearer ${a}`)).status).toBe(429);
    expect((await request(app).get("/api/x").set("X-Forwarded-For", ip).set("Authorization", `Bearer ${b}`)).status).toBe(200);
  });

  it("forged or expired tokens don't buy a fresh bucket: they count against the IP", async () => {
    const app = appWith(2);
    const ip = "203.0.113.4";
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      codes.push((await request(app).get("/api/x").set("X-Forwarded-For", ip).set("Authorization", `Bearer forged-${i}`)).status);
    }
    expect(codes).toEqual([200, 200, 429, 429]);
  });

  it("never limits an SOS, its cancel, or the health check", async () => {
    const app = appWith(1);
    const ip = "203.0.113.3";
    await request(app).get("/api/x").set("X-Forwarded-For", ip);
    expect((await request(app).get("/api/x").set("X-Forwarded-For", ip)).status).toBe(429);
    const id = "8b7f3c3e-2f0a-4c1e-9f5e-0c3a3b8e9d11";
    for (let i = 0; i < 3; i++) {
      expect((await request(app).post("/api/incidents").set("X-Forwarded-For", ip)).status).toBe(200);
      expect((await request(app).post(`/api/incidents/${id}/cancel`).set("X-Forwarded-For", ip)).status).toBe(200);
      expect((await request(app).get("/api/health").set("X-Forwarded-For", ip)).status).toBe(200);
    }
  });
});

describe("every route that changes data has its own rate limit", () => {
  const routers: [string, Router][] = [
    ["/api/auth", authRouter],
    ["/api/guardians", guardiansRouter],
    ["/api/incidents", incidentsRouter],
    ["/api/responder", responderRouter],
    ["/api/locations", locationsRouter],
    ["/api/shares", sharesRouter],
    ["/api/public", publicRouter],
  ];

  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] }; handle: unknown };

  it.each(routers)("%s", (base, router) => {
    const layers = (router as unknown as { stack: Layer[] }).stack;
    const routerWide = layers.filter((l) => !l.route).some((l) => isRateLimiter(l.handle));
    const missing: string[] = [];
    for (const layer of layers) {
      if (!layer.route) continue;
      const methods = Object.keys(layer.route.methods).filter((m) => m !== "get" && m !== "head");
      // Public reads are anonymous, so they count too.
      const mustLimit = methods.length > 0 || base === "/api/public";
      if (!mustLimit || routerWide) continue;
      if (!layer.route.stack.some((s) => isRateLimiter(s.handle))) {
        missing.push(`${methods.join(",") || "get"} ${base}${layer.route.path}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("window counter (socket handshakes and events)", () => {
  it("allows `limit` hits per key per window, then refuses until the window rolls", () => {
    let now = 0;
    const counter = createWindowCounter(2, 1000, () => now);
    expect([counter.hit("a"), counter.hit("a"), counter.hit("a")]).toEqual([true, true, false]);
    expect(counter.hit("b")).toBe(true);
    now = 1000;
    expect(counter.hit("a")).toBe(true);
  });

  it("forgets old keys so memory stays bounded", () => {
    let now = 0;
    const counter = createWindowCounter(1, 1000, () => now);
    for (let i = 0; i < 500; i++) counter.hit(`ip-${i}`);
    now = 5000;
    counter.hit("fresh");
    expect(counter.size()).toBe(1);
  });
});
