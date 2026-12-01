/**
 * Property tests for bugs fixed in the past. Each block names the bug it guards against and states the
 * rule as a property, which fast-check then tries to break with hundreds of generated cases.
 */
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import {
  LOGIN_WINDOW_MS,
  lockedFor,
  MAX_FAILS_ACCOUNT,
  MAX_FAILS_RESPONDER,
  MAX_FAILS_USER,
  recordFailure,
  recordSuccess,
  resetLoginGuard,
} from "../src/lib/loginGuard.js";
import { clampTriggeredAt, TRIGGER_BACKDATE_MAX_MS } from "../src/modules/incidents/service.js";
import { canTransition, type IncidentAction, type IncidentStatus, isOpen, transition } from "../src/modules/incidents/stateMachine.js";
import { incidentForPoint, incidentSpanStart } from "../src/modules/tracking/tracking.routes.js";
import { cleanup, makeUser } from "./helpers.js";

const app = createApp();
afterAll(cleanup);

const ACTIONS: IncidentAction[] = ["create", "activate", "cancel", "userSafe", "ack", "enroute", "resolve"];
const anyDate = fc.oneof(
  fc.date({ noInvalidDate: false }),
  fc.constant(new Date(Number.NaN)),
  fc.integer({ min: -8.64e15, max: 8.64e15 }).map((t) => new Date(t)),
);

describe("incident state machine (bug: SOS pipeline could skip or repeat steps)", () => {
  /** Applies actions in order, skipping the ones the machine refuses, and returns every status visited. */
  const run = (actions: IncidentAction[]) => {
    let status: IncidentStatus | null = null;
    const visited: IncidentStatus[] = [];
    for (const a of actions) {
      if (!canTransition(status, a)) {
        expect(() => transition(status, a)).toThrow();
        continue;
      }
      status = transition(status, a);
      visited.push(status);
    }
    return visited;
  };

  it("a closed incident never changes again", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...ACTIONS), { maxLength: 30 }), (actions) => {
        const visited = run(actions);
        const firstClosed = visited.findIndex((s) => !isOpen(s));
        if (firstClosed >= 0) expect(visited.length).toBe(firstClosed + 1);
      }),
    );
  });

  it("guardians can only be alerted after the grace window: nothing reaches ACTIVE-or-later without passing PENDING", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...ACTIONS), { maxLength: 30 }), (actions) => {
        const visited = run(actions);
        if (visited.length) expect(visited[0]).toBe("PENDING");
        const cancelled = visited.indexOf("CANCELLED");
        if (cancelled >= 0) expect(visited.slice(0, cancelled)).toEqual(["PENDING"]); // cancel only inside the grace window
      }),
    );
  });

  it("status only ever moves forward", () => {
    const rank: Record<IncidentStatus, number> = { PENDING: 0, ACTIVE: 1, ACKNOWLEDGED: 2, EN_ROUTE: 3, RESOLVED: 4, CANCELLED: 4 };
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...ACTIONS), { maxLength: 30 }), (actions) => {
        const visited = run(actions);
        for (let i = 1; i < visited.length; i++) expect(rank[visited[i]!]).toBeGreaterThan(rank[visited[i - 1]!]);
      }),
    );
  });
});

describe("triggeredAt clamp (bug: a phone clock could backdate or future-date an SOS)", () => {
  it("any client timestamp lands inside [now − 15 min, now]", () => {
    fc.assert(
      fc.property(anyDate, fc.integer({ min: 0, max: 4_102_444_800_000 }), (triggered, nowMs) => {
        const now = new Date(nowMs);
        const t = clampTriggeredAt(triggered, now).getTime();
        expect(t).toBeLessThanOrEqual(nowMs);
        expect(t).toBeGreaterThanOrEqual(nowMs - TRIGGER_BACKDATE_MAX_MS);
      }),
    );
  });

  it("is idempotent and leaves in-window values untouched", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: TRIGGER_BACKDATE_MAX_MS }), fc.integer({ min: 1e12, max: 4e12 }), (ago, nowMs) => {
        const now = new Date(nowMs);
        const inWindow = new Date(nowMs - ago);
        expect(clampTriggeredAt(inWindow, now).getTime()).toBe(inWindow.getTime());
        const once = clampTriggeredAt(new Date(nowMs + ago * 7), now);
        expect(clampTriggeredAt(once, now).getTime()).toBe(once.getTime());
      }),
    );
  });
});

describe("login guard (bug: lockout was not per account and IP)", () => {
  beforeEach(resetLoginGuard);

  type Op = { kind: "fail" | "ok"; acct: number; ip: number; advance: number };
  const ops = fc.array(
    fc.record({
      kind: fc.constantFrom<"fail" | "ok">("fail", "fail", "fail", "ok"),
      // Traffic is concentrated on one account and comes in bursts, so the 50-failure account-wide lock
      // (and the trusted-IP exemption from it) is actually reached; window expiries still happen.
      acct: fc.oneof({ weight: 5, arbitrary: fc.constant(0) }, { weight: 4, arbitrary: fc.constant(1) }, { weight: 1, arbitrary: fc.constant(2) }),
      ip: fc.integer({ min: 0, max: 7 }),
      advance: fc.oneof(
        { weight: 20, arbitrary: fc.integer({ min: 0, max: 2_000 }) },
        { weight: 1, arbitrary: fc.constant(LOGIN_WINDOW_MS) },
      ),
    }),
    { minLength: 80, maxLength: 400 },
  );
  const accounts = ["+919700000001", "responder@safetrack.local", "+919700000002"];

  /** Reference model: written from the documented rules, independent of the implementation's data layout. */
  function model() {
    const pair = new Map<string, { n: number; reset: number }>();
    const acct = new Map<string, { n: number; reset: number }>();
    const trusted = new Map<string, number>();
    const bump = (m: Map<string, { n: number; reset: number }>, k: string, now: number) => {
      const e = m.get(k);
      if (e && e.reset > now) e.n++;
      else m.set(k, { n: 1, reset: now + LOGIN_WINDOW_MS });
    };
    const live = (m: Map<string, { n: number; reset: number }>, k: string, now: number) => {
      const e = m.get(k);
      return e && e.reset > now ? e : null;
    };
    return {
      fail(a: string, ip: string, now: number) {
        bump(pair, `${a}|${ip}`, now);
        bump(acct, a, now);
      },
      ok(a: string, ip: string, now: number) {
        pair.delete(`${a}|${ip}`);
        trusted.set(`${a}|${ip}`, now + 30 * 24 * 3600_000);
      },
      locked(a: string, ip: string, now: number) {
        const budget = a.includes("@") ? MAX_FAILS_RESPONDER : MAX_FAILS_USER;
        const p = live(pair, `${a}|${ip}`, now);
        const c = live(acct, a, now);
        return (p != null && p.n >= budget) || (c != null && c.n >= MAX_FAILS_ACCOUNT && (trusted.get(`${a}|${ip}`) ?? 0) <= now);
      },
    };
  }

  it("matches the reference model for any sequence of logins from any IPs", () => {
    fc.assert(
      fc.property(ops, (seq: Op[]) => {
        resetLoginGuard();
        const m = model();
        let now = 1_000_000;
        for (const op of seq) {
          now += op.advance;
          const a = accounts[op.acct]!;
          const ip = `10.0.0.${op.ip}`;
          if (op.kind === "fail") {
            recordFailure(a, ip, now);
            m.fail(a, ip, now);
          } else {
            recordSuccess(a, ip, now);
            m.ok(a, ip, now);
          }
          // The account just touched, seen from every IP (other accounts can't have changed).
          for (let i = 0; i < 8; i++) expect(lockedFor(a, `10.0.0.${i}`, now) > 0).toBe(m.locked(a, `10.0.0.${i}`, now));
        }
      }),
      { numRuns: 1000 },
    );
  }, 60_000);
});

describe("which incident a location point belongs to (bug: old points leaked into an SOS trail)", () => {
  const span = fc.record({
    id: fc.uuid(),
    status: fc.constant("ACTIVE"),
    createdAt: fc.integer({ min: 1e12, max: 1.1e12 }).map((t) => new Date(t)),
    trigOffset: fc.integer({ min: -3_600_000, max: 60_000 }),
    dur: fc.option(fc.integer({ min: 0, max: 3_600_000 }), { nil: null }),
  }).map((s) => ({
    id: s.id,
    status: s.status,
    createdAt: s.createdAt,
    triggeredAt: new Date(s.createdAt.getTime() + s.trigOffset),
    resolvedAt: s.dur == null ? null : new Date(s.createdAt.getTime() + s.dur),
  }));

  it("a point is attached to an incident only if it was recorded inside that incident's span", () => {
    fc.assert(
      fc.property(fc.array(span, { maxLength: 6 }), fc.integer({ min: 0.99e12, max: 1.11e12 }), (spans, at) => {
        const now = new Date(1.2e12);
        const recordedAt = new Date(at);
        const id = incidentForPoint(recordedAt, spans, now);
        const inside = (s: (typeof spans)[number]) => incidentSpanStart(s) <= recordedAt && recordedAt <= (s.resolvedAt ?? now);
        if (id === null) expect(spans.some(inside)).toBe(false);
        else expect(inside(spans.find((s) => s.id === id)!)).toBe(true);
      }),
    );
  });

  it("a span never reaches back more than 15 min before the server saw the SOS", () => {
    fc.assert(
      fc.property(span, (s) => {
        expect(incidentSpanStart(s).getTime()).toBeGreaterThanOrEqual(s.createdAt.getTime() - TRIGGER_BACKDATE_MAX_MS);
      }),
    );
  });
});

describe("against the real API and database", () => {
  it("SOS retries are idempotent: any number of repeats creates one incident", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 5 }), fc.boolean(), async (repeats, withFix) => {
        const { user, token } = await makeUser();
        const body = {
          id: randomUUID(),
          lat: withFix ? 12.97 : null,
          lng: withFix ? 77.59 : null,
          triggeredAt: new Date().toISOString(),
        };
        const ids = new Set<string>();
        for (let i = 0; i < repeats; i++) {
          const res = await request(app).post("/api/incidents").set("Authorization", `Bearer ${token}`).send(body);
          expect([200, 201]).toContain(res.status);
          ids.add(res.body.id);
        }
        expect(ids.size).toBe(1);
        expect(await prisma.incident.count({ where: { userId: user.id } })).toBe(1);
      }),
      { numRuns: 8 },
    );
  });

  it("a user's location history is never readable by another user", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 4 }), async (points) => {
        const owner = await makeUser();
        const other = await makeUser();
        const now = Date.now();
        await request(app)
          .post("/api/incidents")
          .set("Authorization", `Bearer ${owner.token}`)
          .send({ id: randomUUID(), lat: 12.9, lng: 77.5, triggeredAt: new Date(now).toISOString() });
        const batch = Array.from({ length: points }, (_, i) => ({
          id: randomUUID(),
          lat: 12.9 + i / 1000,
          lng: 77.5,
          accuracy: 5,
          recordedAt: new Date(now - i * 1000).toISOString(),
        }));
        await request(app).post("/api/locations").set("Authorization", `Bearer ${owner.token}`).send({ points: batch });

        const current = await request(app).get("/api/incidents/current").set("Authorization", `Bearer ${other.token}`);
        expect(current.body).toBeNull();
        for (const path of ["/api/responder/incidents", `/api/responder/incidents/${randomUUID()}`]) {
          expect((await request(app).get(path).set("Authorization", `Bearer ${other.token}`)).status).toBe(403);
        }
      }),
      { numRuns: 6 },
    );
  });
});
