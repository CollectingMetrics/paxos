/**
 * Exhaustive model check of the SOS lifecycle.
 *
 * Every actor that touches an incident runs concurrently in production: the phone (SOS, cancel, "I'm safe"),
 * the grace timer, the guardian dispatcher, the escalation job and a responder. Each is modelled as atomic steps
 * split exactly where the code awaits (claim lease → check status → send → record), so any interleaving the
 * event loop or a second process could produce is explored. Status changes go through the real
 * `transition()` from the state machine. A breadth-first search visits every reachable state and checks:
 *
 *   S1  An SOS cancelled inside the grace window never alerts anyone.
 *   S2  No guardian gets an alert before the grace window has passed (the incident was activated).
 *   S3  A closed incident never changes again.
 *   S4  Once nothing more can happen, a guardian who was alerted has been told how it ended: their last
 *       message is never a stale "SOS" for an incident that is already over.
 *
 * The search is exhaustive for the model (one incident, one guardian, at most one crash), so a pass is a proof
 * for that model, and a failure prints the shortest event sequence that breaks the property.
 */
import { describe, expect, it } from "vitest";
import { canTransition, type IncidentAction, type IncidentStatus, isLive, isOpen, transition } from "../src/modules/incidents/stateMachine.js";

type Msg = "ALERT" | "ACK" | "ENROUTE" | "RESOLVED";
type Proc = "idle" | "claimed" | "checked" | "sent" | "followed" | "done";

interface State {
  status: IncidentStatus | null;
  activated: boolean;
  /** Dispatcher (ensureDispatched). */
  d: Proc;
  /** `dispatchClaimedAt` is set (persists across a restart) and whether that lease is still fresh. */
  claim: boolean;
  leaseFresh: boolean;
  row: boolean; // Notification row for the guardian (written after the send)
  dispatched: boolean;
  /** Escalation job (realert): check then send. */
  esc: "idle" | "checked" | "done";
  inbox: Msg[];
  crashes: number;
}

const INITIAL: State = {
  status: null,
  activated: false,
  d: "idle",
  claim: false,
  leaseFresh: false,
  row: false,
  dispatched: false,
  esc: "idle",
  inbox: [],
  crashes: 0,
};

/**
 * `fixed` = the current code: after any alert is sent the status is re-checked and a closing message follows if the
 * SOS ended meanwhile (followUpIfClosed), and after a restart a closed incident with a leftover dispatch claim gets
 * the closing message once (closeInterruptedDispatches). `fixed = false` is the code before that change.
 */
function successors(s: State, fixed: boolean): [string, State][] {
  const out: [string, State][] = [];
  const next = (label: string, patch: Partial<State>) => out.push([label, { ...s, ...patch }]);
  const act = (label: string, action: IncidentAction, msg: Msg | null, extra: Partial<State> = {}) => {
    if (!canTransition(s.status, action)) return;
    const to = transition(s.status, action);
    // service.changeStatus: guardians get a status text for ack / en route / a resolve of a live incident.
    const text = msg && (msg !== "RESOLVED" || (s.status && isLive(s.status))) ? [...s.inbox, msg] : s.inbox;
    next(label, { status: to, inbox: text, ...extra });
  };

  // Phone, grace timer, responder.
  act("phone: SOS", "create", null);
  act("timer: grace over → ACTIVE", "activate", null, { activated: true });
  if (s.status === "PENDING") act("phone: cancel", "cancel", null);
  else act("phone: I'm safe", "userSafe", "RESOLVED");
  act("responder: ack", "ack", "ACK");
  act("responder: en route", "enroute", "ENROUTE");
  act("responder: resolve", "resolve", "RESOLVED");

  // Dispatcher (ensureDispatched): claim (CAS: live, not dispatched, no fresh lease) → check live → send →
  // [fixed: re-check, follow up] → record + finish (clears the claim).
  const live = s.status !== null && isLive(s.status);
  const closed = s.status !== null && !isOpen(s.status);
  if (s.d === "idle" && live && !s.dispatched && !(s.claim && s.leaseFresh)) next("dispatch: claim lease", { d: "claimed", claim: true, leaseFresh: true });
  if (s.d === "claimed") {
    if (live) next("dispatch: status is live", { d: "checked" });
    else next("dispatch: not live, release", { d: "idle", claim: false, leaseFresh: false });
  }
  if (s.d === "checked") {
    if (s.row) next("dispatch: guardian already alerted", { d: "sent" });
    else next("dispatch: send alert", { d: "sent", inbox: [...s.inbox, "ALERT"] });
  }
  if (s.d === "sent") {
    if (fixed) next("dispatch: re-check, follow up if closed", { d: "followed", inbox: closed && s.inbox.at(-1) === "ALERT" ? [...s.inbox, "RESOLVED"] : s.inbox });
    else next("dispatch: record + finish", { d: "done", row: true, dispatched: true, claim: false, leaseFresh: false });
  }
  if (s.d === "followed") next("dispatch: record + finish", { d: "done", row: true, dispatched: true, claim: false, leaseFresh: false });
  // A restart drops the in-memory step; the claim stays in the database until its lease goes stale.
  if (["claimed", "checked", "sent", "followed"].includes(s.d) && s.crashes < 1) next("server restarts", { d: "idle", crashes: s.crashes + 1 });
  if (s.d === "idle" && s.claim && s.leaseFresh) next("dispatch lease goes stale", { leaseFresh: false });
  // Recovery sweep, fixed code only: a closed incident with an interrupted dispatch gets the closing message.
  if (fixed && s.d === "idle" && s.claim && !s.leaseFresh && !s.dispatched && closed) {
    next("recovery: closing message for interrupted dispatch", { claim: false, inbox: [...s.inbox, "RESOLVED"] });
  }

  // Escalation: once, for a dispatched incident nobody acknowledged.
  if (s.esc === "idle" && s.dispatched && s.status === "ACTIVE") next("escalation: still unacknowledged", { esc: "checked" });
  if (s.esc === "checked") {
    const inbox = [...s.inbox, "ALERT" as Msg];
    next("escalation: re-send alert", { esc: "done", inbox: fixed && closed ? [...inbox, "RESOLVED"] : inbox });
  }
  return out;
}

type Violation = { property: string; trace: string[] };

function check(fixed: boolean): { states: number; violation: Violation | null } {
  const key = (s: State) => JSON.stringify(s);
  const parent = new Map<string, { from: string | null; label: string }>([[key(INITIAL), { from: null, label: "start" }]]);
  const queue: State[] = [INITIAL];
  const traceTo = (k: string) => {
    const steps: string[] = [];
    for (let cur: string | null = k; cur; cur = parent.get(cur)!.from) steps.unshift(parent.get(cur)!.label);
    return steps.slice(1);
  };

  while (queue.length) {
    const s = queue.shift()!;
    const k = key(s);
    const fail = (property: string) => ({ states: parent.size, violation: { property, trace: traceTo(k) } });
    if (s.status === "CANCELLED" && s.inbox.includes("ALERT")) return fail("S1 cancelled in grace but alerted");
    if (s.inbox.includes("ALERT") && !s.activated) return fail("S2 alert before the grace window passed");
    const succ = successors(s, fixed);
    if (s.status && !isOpen(s.status) && succ.some(([, n]) => n.status !== s.status)) return fail("S3 closed incident changed");
    if (succ.length === 0 && s.status && !isOpen(s.status) && s.inbox.at(-1) === "ALERT") return fail("S4 guardian left with a stale SOS");
    for (const [label, n] of succ) {
      const nk = key(n);
      if (parent.has(nk)) continue;
      parent.set(nk, { from: k, label });
      queue.push(n);
    }
  }
  return { states: parent.size, violation: null };
}

describe("SOS lifecycle model (exhaustive)", () => {
  it("the code before the fix could leave a guardian with a stale SOS", () => {
    const { violation } = check(false);
    expect(violation?.property).toBe("S4 guardian left with a stale SOS");
    // The shortest counterexample: the status check passes, the user taps "I'm safe", then the alert goes out.
    expect(violation?.trace).toContain("dispatch: status is live");
    expect(violation?.trace.indexOf("phone: I'm safe")).toBeGreaterThan(violation!.trace.indexOf("dispatch: status is live"));
  });

  it("the current code keeps every safety property in every reachable state, including across a restart", () => {
    const { states, violation } = check(true);
    expect(violation).toBeNull();
    expect(states).toBeGreaterThan(100); // sanity: the search really explored the space
  });
});
