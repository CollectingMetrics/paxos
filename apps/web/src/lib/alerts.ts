// Responder-wide alert state. Lives outside any page so the alarm keeps ringing while the
// responder is on an incident page, and survives route changes.
//
// Rules:
// - The alarm loops while ANY incident is ACTIVE (= not yet acknowledged). It stops on acknowledgement.
// - An extra immediate chime on ESCALATED / RETRIGGERED / NO_GUARDIAN_REACHABLE, and when a refetch
// (initial load, reconnect) discovers an ACTIVE incident we hadn't seen (the socket was down when it fired).
// - While ringing, the tab title and favicon flash.
import { useSyncExternalStore } from "react";
import { api, isAuthError } from "./api";
import { alarm } from "./alarm";
import { getResponderSocket, onReconnect } from "./socket";
import {
  type IncidentNewPayload,
  type IncidentUpdatePayload,
  type ResponderIncidentListItem,
  updateEvent,
} from "./types";

export interface AlertsState {
  /** ACTIVE (unacknowledged) incident ids → patient name (for the title). */
  active: ReadonlyMap<string, string>;
  /** Incidents for which the server reported NO_GUARDIAN_REACHABLE. */
  noGuardian: ReadonlySet<string>;
}

const RING_EVENTS = new Set(["ESCALATED", "RETRIGGERED", "NO_GUARDIAN_REACHABLE"]);

let state: AlertsState = { active: new Map(), noGuardian: new Set() };
const listeners = new Set<() => void>();
let everSynced = false;
/** When each ACTIVE id entered the set via the socket, so an older in-flight list can't silence it. */
const addedAt = new Map<string, number>();
/** When each id left ACTIVE via the socket, so an older in-flight list can't resurrect it. */
const removedAt = new Map<string, number>();

function set(next: Partial<AlertsState>) {
  state = { ...state, ...next };
  alarm.setRinging(state.active.size > 0);
  updateTabFlash();
  listeners.forEach((fn) => fn());
}

export const alerts = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  getState: () => state,

  /**
 * Feed the full OPEN list (from any page's fetch). New ACTIVE ids ring immediately.
 * `requestedAt` = when that request was sent: ids the socket added after it stay (the list is older).
 */
  syncOpenList(list: ResponderIncidentListItem[], requestedAt: number) {
    const active = new Map<string, string>();
    let discovered = false;
    for (const i of Array.isArray(list) ? list : []) {
      if (!i || typeof i.id !== "string" || i.status !== "ACTIVE") continue;
      if ((removedAt.get(i.id) ?? 0) > requestedAt) continue;
      active.set(i.id, i.user?.name ?? "");
      if (!state.active.has(i.id)) discovered = true;
    }
    for (const [id, name] of state.active) {
      if (!active.has(id) && (addedAt.get(id) ?? 0) > requestedAt) active.set(id, name);
    }
    for (const id of [...addedAt.keys()]) if (!active.has(id)) addedAt.delete(id);
    // A loop that's already on keeps ringing; a fresh discovery after it had stopped gets a chime now
    // via setRinging(true). Only force an extra chime when the loop was already on and this is a reconnect.
    if (discovered && everSynced && state.active.size > 0) alarm.playEmergencyChime();
    everSynced = true;
    set({ active });
  },

  onIncidentNew(p: IncidentNewPayload) {
    if (p.status !== "ACTIVE" || state.active.has(p.id)) return;
    const active = new Map(state.active);
    active.set(p.id, p.userName);
    addedAt.set(p.id, Date.now());
    if (state.active.size > 0) alarm.playEmergencyChime();
    set({ active });
  },

  onIncidentUpdate(p: IncidentUpdatePayload) {
    const ev = updateEvent(p);
    let noGuardian = state.noGuardian;
    if (ev?.type === "NO_GUARDIAN_REACHABLE" && !noGuardian.has(p.id)) {
      const next = new Set(noGuardian);
      next.add(p.id);
      noGuardian = next;
    }
    let active = state.active;
    if (p.status !== "ACTIVE") removedAt.set(p.id, Date.now());
    if (p.status === "ACTIVE" && !active.has(p.id)) {
      const next = new Map(active);
      next.set(p.id, "");
      active = next;
      addedAt.set(p.id, Date.now());
    } else if (p.status !== "ACTIVE" && active.has(p.id)) {
      const next = new Map(active);
      next.delete(p.id);
      active = next;
      addedAt.delete(p.id);
    }
    if (ev && RING_EVENTS.has(ev.type) && p.status === "ACTIVE") alarm.playEmergencyChime();
    if (active !== state.active || noGuardian !== state.noGuardian) set({ active, noGuardian });
  },

  /** From an incident detail fetch: its events say whether no guardian could be reached. */
  markNoGuardian(id: string, flagged: boolean) {
    if (flagged === state.noGuardian.has(id)) return;
    const noGuardian = new Set(state.noGuardian);
    if (flagged) noGuardian.add(id);
    else noGuardian.delete(id);
    set({ noGuardian });
  },

  reset() {
    everSynced = false;
    addedAt.clear();
    removedAt.clear();
    set({ active: new Map(), noGuardian: new Set() });
  },
};

export function useAlerts(): AlertsState {
  return useSyncExternalStore(alerts.subscribe, alerts.getState, alerts.getState);
}

// ── Tab title + favicon flash ──
// The alert icon is a static asset (public/favicon-alert.svg), so no raw colour lives in code (Beacon).
const ALERT_FAVICON = "/favicon-alert.svg";
let flashTimer: ReturnType<typeof setInterval> | null = null;
let baseTitle: string | null = null;
let baseIcon: string | null = null;

function iconLink(): HTMLLinkElement | null {
  return document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
}

function updateTabFlash() {
  const count = state.active.size;
  if (count > 0 && !flashTimer) {
    baseTitle = document.title;
    baseIcon = iconLink()?.href ?? null;
    let on = false;
    const tick = () => {
      on = !on;
      const n = state.active.size;
      document.title = on ? `(${n}) SOS: unacknowledged` : baseTitle ?? "SafeTrack";
      const link = iconLink();
      if (link) link.href = on ? ALERT_FAVICON : baseIcon ?? link.href;
    };
    tick();
    flashTimer = setInterval(tick, 1000);
  } else if (count === 0 && flashTimer) {
    clearInterval(flashTimer);
    flashTimer = null;
    if (baseTitle !== null) document.title = baseTitle;
    const link = iconLink();
    if (link && baseIcon) link.href = baseIcon;
  }
}

/**
 * Start listening for responder alerts. Mounted once by the responder shell; returns the cleanup.
 * Pages may also feed `alerts.syncOpenList` from their own fetches.
 */
export function startResponderAlerts(): () => void {
  const socket = getResponderSocket();
  let seq = 0;
  let disposed = false;

  const refetch = () => {
    const mine = ++seq;
    const requestedAt = Date.now();
    api<ResponderIncidentListItem[]>("/responder/incidents?scope=open")
      .then((list) => {
        if (!disposed && mine === seq) alerts.syncOpenList(list, requestedAt);
      })
      .catch((e) => {
        if (!isAuthError(e)) console.warn("alerts: open list refetch failed");
      });
  };

  const onNew = (p: IncidentNewPayload) => alerts.onIncidentNew(p);
  const onUpdate = (p: IncidentUpdatePayload) => alerts.onIncidentUpdate(p);
  socket.on("incident:new", onNew);
  socket.on("incident:update", onUpdate);
  const offReconnect = onReconnect(socket, refetch);
  alarm.probe();
  refetch();

  return () => {
    disposed = true;
    offReconnect();
    socket.off("incident:new", onNew);
    socket.off("incident:update", onUpdate);
    alerts.reset();
  };
}
