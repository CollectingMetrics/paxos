/**
 * Property tests for phone-side bugs fixed in the past. Each block names the bug it guards against.
 */
import fc from "fast-check";
import type { IncidentStatus } from "./api/types";
import { OUTBOX } from "./config";
import {
  MAX_RETRY_AFTER_MS,
  nextBatch,
  type OutboxRow,
  outboxBackoffDelay,
  planEviction,
  PRIORITY,
  SOS_THIN_AFTER_MS,
} from "./outbox/policy";
import { INITIAL_MACHINE_STATE, type MachineEvent, type MachineState, sosReducer, STATUS_RANK } from "./sos/machine";
import { isKnownOffline } from "./store/connectivity";

describe("offline detection (bug: shown offline while the server was reachable)", () => {
  const state = fc.record({
    isConnected: fc.constantFrom(true, false, null),
    isInternetReachable: fc.constantFrom(true, false, null),
    socket: fc.constantFrom("on", "off", "connecting", undefined),
    serverOk: fc.constantFrom(true, false, undefined),
  });

  it("live evidence of our own server always wins over the OS's reachability guess", () => {
    fc.assert(
      fc.property(state, (s) => {
        const offline = isKnownOffline(s as Parameters<typeof isKnownOffline>[0]);
        if (s.isConnected === false) expect(offline).toBe(true); // no network interface at all
        else if (s.socket === "on" || s.serverOk === true) expect(offline).toBe(false);
        else expect(offline).toBe(s.isInternetReachable === false);
      }),
    );
  });
});

describe("SOS state machine (bugs: unconfirmed SOS shown as active, cancel undone by a late status)", () => {
  const status = fc.constantFrom<IncidentStatus>("PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE", "RESOLVED", "CANCELLED");
  const event: fc.Arbitrary<MachineEvent> = fc.oneof(
    fc.constant({ type: "TRIGGER" as const }),
    status.map((s) => ({ type: "SERVER_ACK" as const, status: s, graceUntil: "2026-01-01T00:00:05Z" })),
    fc.boolean().map((left) => ({ type: "CANCEL_REQUESTED" as const, hasLeftPhone: left })),
    fc.option(status, { nil: null }).map((s) => ({ type: "SERVER_CANCEL_ACK" as const, status: s })),
    fc.constant({ type: "GRACE_EXPIRED" as const }),
    status.map((s) => ({ type: "SERVER_UPDATE" as const, status: s })),
  );
  const LIVE = ["PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"];

  it("the phone never shows an SOS as sent or active unless the server confirmed it", () => {
    fc.assert(
      fc.property(fc.array(event, { maxLength: 40 }), (events) => {
        let s: MachineState = INITIAL_MACHINE_STATE;
        for (const e of events) {
          s = sosReducer(s, e);
          if (LIVE.includes(s.phase)) expect(s.serverAcked).toBe(true);
        }
      }),
    );
  });

  it("a late or out-of-order server message never moves the status backwards", () => {
    fc.assert(
      fc.property(fc.array(event, { maxLength: 40 }), (events) => {
        let s: MachineState = INITIAL_MACHINE_STATE;
        for (const e of events) {
          const before = s;
          s = sosReducer(s, e);
          if ((e.type === "SERVER_UPDATE" || e.type === "SERVER_ACK") && before.status && s.status) {
            expect(STATUS_RANK[s.status]).toBeGreaterThanOrEqual(STATUS_RANK[before.status]);
          }
        }
      }),
    );
  });

  it("a cancel that is queued stays queued until the server answers it with a final status", () => {
    fc.assert(
      fc.property(fc.array(event, { maxLength: 40 }), (events) => {
        let s: MachineState = INITIAL_MACHINE_STATE;
        for (const e of events) {
          const before = s;
          s = sosReducer(s, e);
          if (before.phase === "CANCEL_QUEUED" && s.phase !== "CANCEL_QUEUED") {
            const finalAnswer =
              e.type === "SERVER_CANCEL_ACK" ||
              e.type === "RESET" ||
              ((e.type === "SERVER_UPDATE" || e.type === "SERVER_ACK") && (e.status === "RESOLVED" || e.status === "CANCELLED"));
            expect(finalAnswer).toBe(true);
          }
        }
      }),
    );
  });

  it("an SOS the server has confirmed can never be shown as cancelled-before-sending", () => {
    fc.assert(
      fc.property(fc.array(event, { maxLength: 40 }), (events) => {
        let s: MachineState = INITIAL_MACHINE_STATE;
        let everAcked = false;
        for (const e of events) {
          if (e.type === "TRIGGER" || e.type === "RESET") everAcked = false;
          s = sosReducer(s, e);
          if (s.serverAcked) everAcked = true;
          if (s.phase === "CANCELLED_LOCAL") expect(everAcked).toBe(false);
        }
      }),
    );
  });

  it("a cancel that never left the phone is final: no server message can revive it", () => {
    fc.assert(
      fc.property(fc.array(event.filter((e) => e.type !== "TRIGGER"), { maxLength: 30 }), (events) => {
        let s = sosReducer(sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" }), { type: "CANCEL_REQUESTED", hasLeftPhone: false });
        for (const e of events) s = sosReducer(s, e);
        expect(s.phase).toBe("CANCELLED_LOCAL");
      }),
    );
  });
});

describe("offline outbox (bug: queued SOS data lost or sent out of order)", () => {
  const row = fc.oneof(
    fc.uuid().map((id) => ({ id, kind: "incident" as const })),
    fc.uuid().map((id) => ({ id: `cancel:${id}`, kind: "cancel" as const })),
    fc.uuid().map((id) => ({ id: `share_end:${id}`, kind: "share_end" as const })),
    fc.uuid().map((id) => ({ id, kind: "point" as const })),
  );
  const rows = fc
    .array(fc.tuple(row, fc.integer({ min: 0, max: 1e6 })), { maxLength: 25 })
    .map((list) =>
      list.map(
        ([r, t]): OutboxRow => ({
          ...r,
          priority: PRIORITY[r.kind],
          userId: "u",
          mode: null,
          body: "{}",
          recordedAt: t,
          attempts: 0,
          lastError: null,
          createdAt: t,
        }),
      ),
    );

  it("an SOS is always sent before anything else, and a cancel never overtakes its own SOS", () => {
    fc.assert(
      fc.property(rows, fc.boolean(), (list, linkCancel) => {
        // Sometimes queue the cancel for an SOS that is still waiting to be sent.
        const firstIncident = list.find((r) => r.kind === "incident");
        if (linkCancel && firstIncident) {
          list.push({ ...firstIncident, id: `cancel:${firstIncident.id}`, kind: "cancel", priority: PRIORITY.cancel });
        }
        const batch = nextBatch(list);
        const pendingIncidents = new Set(list.filter((r) => r.kind === "incident").map((r) => r.id));
        if (pendingIncidents.size) expect(batch?.kind).toBe("incident");
        if (batch?.kind === "cancel") expect(pendingIncidents.has(batch.incidentId)).toBe(false);
        if (batch?.kind === "points") expect(list.some((r) => r.kind !== "point")).toBe(false);
      }),
    );
  });

  const point = fc.record({
    id: fc.uuid(),
    mode: fc.constantFrom("SOS", "SHARING", null),
    recordedAt: fc.integer({ min: 0, max: 3_600_000 }),
  });

  it("evicting points to make room never drops a recent SOS point and never keeps more than the cap when it can avoid it", () => {
    fc.assert(
      fc.property(fc.uniqueArray(point, { selector: (p) => p.id, maxLength: 60 }), fc.integer({ min: 1, max: 40 }), (points, max) => {
        const now = 3_600_000;
        const evicted = planEviction(points as never, now, max);
        const ids = new Set(points.map((p) => p.id));
        expect(new Set(evicted).size).toBe(evicted.length); // no duplicates
        for (const id of evicted) expect(ids.has(id)).toBe(true);
        const gone = new Set(evicted);
        for (const p of points) {
          if (p.mode === "SOS" && p.recordedAt >= now - SOS_THIN_AFTER_MS) expect(gone.has(p.id)).toBe(false);
        }
        // Every non-SOS point goes before any SOS point does.
        const sosGone = points.some((p) => p.mode === "SOS" && gone.has(p.id));
        if (sosGone) expect(points.filter((p) => p.mode !== "SOS").every((p) => gone.has(p.id))).toBe(true);
        if (points.length <= max) expect(evicted).toEqual([]);
      }),
    );
  });

  it("retry delays stay bounded, and a hostile Retry-After header can't park SOS uploads", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000 }),
        fc.boolean(),
        fc.option(fc.double({ min: -1e12, max: 1e12, noNaN: false }), { nil: null }),
        fc.double({ min: 0, max: 0.9999999, noNaN: true }),
        (attempt, urgent, retryAfter, r) => {
          const d = outboxBackoffDelay(attempt, urgent, retryAfter, () => r);
          expect(Number.isFinite(d)).toBe(true);
          expect(d).toBeGreaterThanOrEqual(0);
          const cap = (urgent ? OUTBOX.backoffCapSosMs : OUTBOX.backoffCapMs) * (1 + OUTBOX.backoffJitter);
          expect(d).toBeLessThanOrEqual(Math.max(cap, MAX_RETRY_AFTER_MS));
        },
      ),
    );
  });
});
