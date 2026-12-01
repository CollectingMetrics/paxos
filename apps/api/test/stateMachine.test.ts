import { describe, expect, it } from "vitest";
import { AppError } from "../src/lib/errors.js";
import {
  canTransition,
  type IncidentAction,
  type IncidentStatus,
  transition,
} from "../src/modules/incidents/stateMachine.js";

const ALL: IncidentStatus[] = ["PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE", "RESOLVED", "CANCELLED"];
const ACTIONS: IncidentAction[] = ["create", "activate", "cancel", "userSafe", "ack", "enroute", "resolve"];

const LEGAL: [IncidentStatus | null, IncidentAction, IncidentStatus][] = [
  [null, "create", "PENDING"],
  ["PENDING", "activate", "ACTIVE"],
  ["PENDING", "cancel", "CANCELLED"],
  ["ACTIVE", "ack", "ACKNOWLEDGED"],
  ["ACTIVE", "enroute", "EN_ROUTE"],
  ["ACKNOWLEDGED", "enroute", "EN_ROUTE"],
  ["ACTIVE", "resolve", "RESOLVED"],
  ["ACKNOWLEDGED", "resolve", "RESOLVED"],
  ["EN_ROUTE", "resolve", "RESOLVED"],
  ["ACTIVE", "userSafe", "RESOLVED"],
  ["ACKNOWLEDGED", "userSafe", "RESOLVED"],
  ["EN_ROUTE", "userSafe", "RESOLVED"],
];

describe("incident state machine", () => {
  it.each(LEGAL)("%s --%s--> %s", (from, action, to) => {
    expect(transition(from, action)).toBe(to);
    expect(canTransition(from, action)).toBe(true);
  });

  it("rejects every other transition with 409 INVALID_TRANSITION", () => {
    const legal = new Set(LEGAL.map(([f, a]) => `${f}:${a}`));
    let checked = 0;
    for (const from of [null, ...ALL]) {
      for (const action of ACTIONS) {
        if (legal.has(`${from}:${action}`)) continue;
        checked++;
        expect(canTransition(from, action)).toBe(false);
        try {
          transition(from, action);
          throw new Error(`expected ${from} --${action}--> to throw`);
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).status).toBe(409);
          expect((err as AppError).code).toBe("INVALID_TRANSITION");
        }
      }
    }
    expect(checked).toBe(7 * 7 - LEGAL.length);
  });

  it("terminal states accept nothing", () => {
    for (const s of ["RESOLVED", "CANCELLED"] as const) {
      for (const a of ACTIONS) expect(canTransition(s, a)).toBe(false);
    }
  });

  it("a PENDING incident can never be resolved without being activated", () => {
    expect(canTransition("PENDING", "resolve")).toBe(false);
    expect(canTransition("PENDING", "userSafe")).toBe(false);
    expect(canTransition("PENDING", "ack")).toBe(false);
  });
});
