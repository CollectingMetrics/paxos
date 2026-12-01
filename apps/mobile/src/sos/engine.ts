// SOS engine. Every phase/status change goes through the pure reducer in./machine.
//
// Rules this file enforces:
// - SOS never waits: store → enqueue → urgent flush happen before any GPS / FGS work, and the
// screen navigates without awaiting anything. GPS (300 ms race) and the foreground service run in the background.
// - Never claim delivery without a server ack. Automatic SMS fallback when the SOS can't get out:
// offline at trigger · no ack within SOS.smsFallbackAfterMs · rejected · outbox AUTH-blocked · zero reachable
// guardians · enqueue failure.
// - Fixes older than SOS.maxFixAgeMs are never sent as "where she is"; `fixAt`/`accuracy`/`battery`.
// - Server reconciliation is read-only and never downgrades a newer local SOS; the tracking mode
// is only re-applied when it actually changes.
import * as Battery from "expo-battery";
import * as Location from "expo-location";
import { AccessibilityInfo, AppState, Vibration, type AppStateStatus } from "react-native";
import { getCurrentIncident } from "../api/incidents";
import {
  isOpenStatus,
  type IncidentDetailDTO,
  type IncidentEventDTO,
  type IncidentIn,
  type IncidentStatus,
  type IncidentUpdateEvent,
  type NotificationUpdateEvent,
  type TrackingMode,
} from "../api/types";
import { resumeDeferredExpiry, setSosAuthBlockedHandler } from "../auth/actions";
import { SOS } from "../config";
import { kv } from "../db/kv";
import { t } from "../i18n";
import { newId } from "../lib/ids";
import { log } from "../lib/log";
import { serverIsoToLocalMs } from "../lib/time";
import { notifyLocal } from "../notifications/local";
import { syncOngoingNotification } from "../notifications/ongoing";
import {
  dropIfUnsent,
  enqueueCancel,
  enqueueIncident,
  enqueuePoints,
  flush,
  onOutboxEvent,
  retargetCancel,
  type OutboxEvent,
} from "../outbox";
import { isKnownOffline, useConnectivity } from "../store/connectivity";
import { useGuardians } from "../store/guardians";
import {
  isSosOpen,
  isTerminalPhase,
  useIncident,
  type IncidentPhase,
  type LocalIncident,
  type SmsFallbackReason,
} from "../store/incident";
import { useTracking, type Fix } from "../store/tracking";
import { ensureMode } from "../tracking/engine";
import { sosReducer, type MachineEvent, type MachineState } from "./machine";
import { openSmsFallback } from "./smsFallback";

// ───────────────────────────── helpers ─────────────────────────────

const ANNOUNCE_KEYS = [
  "QUEUED",
  "PENDING",
  "ACTIVE",
  "ACKNOWLEDGED",
  "EN_ROUTE",
  "RESOLVED",
  "CANCELLED",
  "CANCELLED_LOCAL",
  "CANCEL_QUEUED",
  "notSent",
] as const;
type AnnounceKey = (typeof ANNOUNCE_KEYS)[number];

/** Announces incident state transitions to screen readers (TalkBack). */
export function announceIncidentStatus(status: IncidentStatus | IncidentPhase | string): void {
  try {
    if (!(ANNOUNCE_KEYS as readonly string[]).includes(status)) return;
    if (typeof AccessibilityInfo?.announceForAccessibility === "function") {
      AccessibilityInfo.announceForAccessibility(t(`sosFlow.announce.${status as AnnounceKey}`));
    }
  } catch {
    /* best-effort */
  }
}

function startVibration() {
  try {
    Vibration.cancel();
    Vibration.vibrate([0, 300, 150, 300, 150, 300, 400, 700, 200, 700, 200, 700, 400, 300, 150, 300, 150, 300], true);
  } catch {
    /* no vibrator */
  }
}

function stopVibration() {
  try {
    Vibration.cancel();
  } catch {
    /* ignore */
  }
}

/** Resolve `p`, or `fallback` after `ms` (never rejects). */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/** A fix is only used as the SOS location if it is recent. */
export function freshFix(fix: Fix | null | undefined, now: number = Date.now()): Fix | null {
  if (!fix || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lng) || !Number.isFinite(fix.at)) return null;
  return now - fix.at <= SOS.maxFixAgeMs && fix.at <= now + 60_000 ? fix : null;
}

/** When the cancel window ends on the phone's clock (server graceUntil, skew-corrected). */
export function countdownEndsAt(c: Pick<LocalIncident, "graceUntil" | "localGraceUntil" | "triggeredAt">): number {
  return (
    serverIsoToLocalMs(c.graceUntil) ?? c.localGraceUntil ?? (Date.parse(c.triggeredAt) || Date.now()) + SOS.graceMs
  );
}

/** Mode to return to once the SOS is over: SHARING if a share is still live, else OFF. */
function modeAfterSos(now: number = Date.now()): TrackingMode {
  const share = useTracking.getState().share;
  return share && Date.parse(share.expiresAt) > now ? "SHARING" : "OFF";
}

const current = () => useIncident.getState().current;

/** Needs urgent retries: an unsent SOS, or a cancel/"I'm safe" still on its way. */
const needsUrgentFlush = (c: LocalIncident | null): boolean =>
  isSosOpen(c) && (!c.serverAcked || c.phase === "CANCEL_QUEUED");

// ───────────────────────────── persistence ─────────────────────────────

let persistChain: Promise<void> = Promise.resolve();

/** Waits between persist attempts. A lost write would restore a stale SOS after a kill. */
export const PERSIST_RETRY_MS: readonly number[] = [50, 250, 1000];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function writeSnapshot(): Promise<void> {
  // Re-read on every attempt: a retry writes the newest state, never an outdated one.
  const snapshot = current();
  if (!snapshot || isTerminalPhase(snapshot.phase)) await kv.del("incident.current");
  else await kv.set("incident.current", snapshot);
}

/** Write the store's incident to kv in order (terminal → delete), retrying transient failures. Never throws. */
function persist(): Promise<void> {
  persistChain = persistChain.then(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        await writeSnapshot();
        return;
      } catch (e) {
        if (attempt >= PERSIST_RETRY_MS.length) {
          log.warn("sos: persist failed", e);
          return;
        }
        log.debug("sos: persist retry", attempt + 1);
        await sleep(PERSIST_RETRY_MS[attempt]!);
      }
    }
  });
  return persistChain;
}

// ───────────────────────────── reducer bridge ─────────────────────────────

const machineOf = (c: LocalIncident): MachineState => ({
  phase: c.phase,
  status: c.status,
  serverAcked: c.serverAcked,
  graceUntil: c.graceUntil,
});

const sameMachine = (a: MachineState, b: MachineState) =>
  a.phase === b.phase && a.status === b.status && a.serverAcked === b.serverAcked && a.graceUntil === b.graceUntil;

/** Patch non-machine fields (fallback flags, deliveries, events) and persist. */
function patch(extra: Partial<LocalIncident>): void {
  if (!current()) return;
  useIncident.getState().patchCurrent(extra);
  void persist();
}

/**
 * Apply a reducer event (plus non-machine fields) to the current incident, persist it, and run the side effects
 * of the phase change. Synchronous on the store so outbox listeners see a consistent state immediately.
 */
function dispatch(event: MachineEvent, extra: Partial<LocalIncident> = {}): LocalIncident | null {
  const before = current();
  if (!before) return null;
  const prev = machineOf(before);
  const next = sosReducer(prev, event);
  const changed = !sameMachine(prev, next) && next.phase !== "IDLE";
  if (!changed && Object.keys(extra).length === 0) return before;
  const p: Partial<LocalIncident> = { ...extra };
  if (changed) {
    p.phase = next.phase as IncidentPhase;
    p.status = next.status;
    p.serverAcked = next.serverAcked;
    p.graceUntil = next.graceUntil;
  }
  useIncident.getState().patchCurrent(p);
  const after = current()!;
  void persist();
  if (after.phase !== before.phase) onPhaseChange(before, after);
  return after;
}

function onPhaseChange(before: LocalIncident, after: LocalIncident): void {
  announceIncidentStatus(after.phase);
  log.info(`sos: ${before.phase} → ${after.phase}`);
  // The lock-screen notification follows the phase ("Sending SOS…" until the server has it and the
  // cancel window is over, then "SOS active").
  void syncOngoingNotification();
  if (isTerminalPhase(after.phase)) {
    stopVibration();
    clearTimers();
    unhookAppState();
    void ensureMode(modeAfterSos());
    void resumeDeferredExpiry();
    return;
  }
  if (after.phase === "PENDING") scheduleGraceTimer();
  if (after.phase === "ACTIVE" && after.serverAcked && linkedGuardianCount() === 0) {
    requestSmsFallback("NO_GUARDIANS");
  }
}

const linkedGuardianCount = () => useGuardians.getState().guardians.filter((g) => g.linked).length;

// ───────────────────────────── timers ─────────────────────────────

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryStep = 0;
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
let graceTimer: ReturnType<typeof setTimeout> | null = null;
let appStateHooked = false;
let appStateSub: { remove: () => void } | null = null;

function clearTimers() {
  if (retryTimer) clearTimeout(retryTimer);
  if (fallbackTimer) clearTimeout(fallbackTimer);
  if (graceTimer) clearTimeout(graceTimer);
  retryTimer = fallbackTimer = graceTimer = null;
  retryStep = 0;
}

/**
 * Removes the SMS auto-open AppState listener. Only for a finished SOS (terminal phase), right before a
 * new trigger, and the test reset: never while an SOS (even an offline, cancelling one) is still open.
 */
function unhookAppState() {
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
  appStateHooked = false;
}

/** +0, +1, +2, +3, +5, +8, +13 s, then every 10 s (±10 %), for as long as it's needed. */
function nextRetryDelay(step: number): number {
  const s = SOS.retryScheduleMs;
  const base = step + 1 < s.length ? s[step + 1]! - s[step]! : SOS.retryEveryMsAfterSchedule;
  const jitter = 1 + (Math.random() * 2 - 1) * SOS.retryJitter;
  return Math.max(250, Math.round(base * jitter));
}

function scheduleRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (!needsUrgentFlush(current())) {
    retryStep = 0;
    return;
  }
  const delay = nextRetryDelay(retryStep);
  retryStep += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushUrgent();
  }, delay);
}

/** One urgent flush + reschedule. The outbox is single-flight, so overlapping callers share a run. */
async function flushUrgent(): Promise<void> {
  try {
    const r = await flush({ urgent: true });
    if (r.blocked === "AUTH") requestSmsFallback("AUTH");
  } catch (e) {
    log.warn("sos: urgent flush failed", e);
  }
  scheduleRetry();
}

/** Server-acked PENDING: advance to ACTIVE at graceUntil (skew-corrected) even if the screen isn't mounted. */
function scheduleGraceTimer(): void {
  if (graceTimer) clearTimeout(graceTimer);
  graceTimer = null;
  const c = current();
  if (!c || c.phase !== "PENDING" || !c.serverAcked) return;
  const wait = Math.max(0, countdownEndsAt(c) - Date.now());
  graceTimer = setTimeout(() => {
    graceTimer = null;
    dispatch({ type: "GRACE_EXPIRED" });
  }, wait);
}

function scheduleFallbackTimer(c: LocalIncident): void {
  if (fallbackTimer) clearTimeout(fallbackTimer);
  const wait = Math.max(0, Date.parse(c.triggeredAt) + SOS.smsFallbackAfterMs - Date.now());
  const id = c.id;
  fallbackTimer = setTimeout(() => {
    fallbackTimer = null;
    const now = current();
    if (now && now.id === id && !now.serverAcked) requestSmsFallback("NO_ACK");
  }, wait);
}

// ───────────────────────────── SMS fallback ─────────────────────────────

function hookAppState(): void {
  if (appStateHooked) return;
  appStateHooked = true;
  try {
    appStateSub = AppState.addEventListener("change", (s: AppStateStatus) => {
      if (s === "active") void autoOpenSmsOnce();
    });
  } catch {
    appStateSub = null;
    appStateHooked = false;
  }
}

/**
 * The composer opens by itself only when the SOS can't get out. NO_GUARDIANS means the server HAS
 * the SOS (the response team sees it); only the Telegram leg is missing, so the SOS screen offers SMS in-app
 * without yanking the user into another app.
 */
export const AUTO_OPEN_SMS: Readonly<Record<SmsFallbackReason, boolean>> = {
  OFFLINE: true,
  NO_ACK: true,
  REJECTED: true,
  AUTH: true,
  ENQUEUE_FAILED: true,
  NO_GUARDIANS: false,
};

/**
 * Record that the SOS needs the SMS fallback (first reason wins, once per incident, never after a cancel)
 * and, when the SOS can't get out (AUTO_OPEN_SMS), open the composer automatically once. The SOS screen also takes
 * the user to /sos/offline.
 */
export function requestSmsFallback(reason: SmsFallbackReason): void {
  const c = current();
  if (!isSosOpen(c) || c.phase === "CANCEL_QUEUED" || c.fallback) return;
  log.warn(`sos: SMS fallback (${reason})`);
  patch({ fallback: { reason, at: Date.now(), presented: false, autoOpened: false } });
  if (!AUTO_OPEN_SMS[reason]) return; // delivered online: no "not sent" announcement, no composer, no nudge
  announceIncidentStatus("notSent");
  hookAppState();
  if (AppState.currentState === "active") {
    void autoOpenSmsOnce();
  } else {
    // The composer needs a visible activity (lock-screen trigger): nudge the user instead.
    void notifyLocal("noInternetSms").catch(() => undefined);
  }
}

/** Opens the composer automatically at most once per incident. Never throws. */
export async function autoOpenSmsOnce(): Promise<void> {
  const c = current();
  if (!isSosOpen(c) || !c.fallback || c.fallback.autoOpened || c.phase === "CANCEL_QUEUED") return;
  if (!AUTO_OPEN_SMS[c.fallback.reason]) return;
  patch({ fallback: { ...c.fallback, autoOpened: true } });
  await openSmsFallback();
}

/** The SOS screen took the user to /sos/offline for this incident (so it doesn't do it twice). */
export function markFallbackPresented(): void {
  const c = current();
  if (!c?.fallback || c.fallback.presented) return;
  patch({ fallback: { ...c.fallback, presented: true } });
}

// ───────────────────────────── outbox + auth listeners ─────────────────────────────

function handleOutboxEvent(e: OutboxEvent): void {
  const c = current();
  if (!c) return;
  switch (e.type) {
    case "incident:acked": {
      if (e.localId !== c.id) return; // ack for an older incident
      const inc = e.incident;
      if (inc.id !== c.id) {
        log.info("sos: folded into an open incident, adopting server id");
        void retargetCancel(c.id, inc.id); // belt and braces: flush already retargets before the ack
      }
      dispatch(
        { type: "SERVER_ACK", status: inc.status, graceUntil: inc.graceUntil },
        { id: inc.id, outcome: inc.outcome ?? c.outcome ?? null },
      );
      scheduleGraceTimer();
      return;
    }
    case "incident:rejected":
      if (e.localId === c.id) requestSmsFallback("REJECTED");
      return;
    case "cancel:acked":
      if (e.incidentId !== c.id) return;
      dispatch({ type: "SERVER_CANCEL_ACK", status: e.status });
      if (e.status === null) void refreshIncident();
      return;
    case "blocked":
      if (isSosOpen(c)) requestSmsFallback("AUTH");
      return;
    default:
      return;
  }
}

onOutboxEvent(handleOutboxEvent);

// A 401 during an open SOS → SMS fallback, stay on the SOS screen (sign-out deferred until it ends).
setSosAuthBlockedHandler(() => {
  const c = current();
  if (!isSosOpen(c)) return false;
  useTracking.getState().setUploadBlocked("AUTH");
  requestSmsFallback("AUTH");
  return true;
});

// ───────────────────────────── trigger ─────────────────────────────

export interface TriggerOptions {
  trigger?: "APP_BUTTON" | "NOTIFICATION_ACTION";
}

async function readBattery(): Promise<number | null> {
  const level = await Battery.getBatteryLevelAsync();
  return typeof level === "number" && level >= 0 ? Math.round(level * 100) : null;
}

/** Background, after the SOS row is queued: a quick last-known fix (300 ms race) goes out as an SOS point. */
async function quickFixInBackground(battery: number | null): Promise<void> {
  try {
    const loc = await withTimeout(Location.getLastKnownPositionAsync(), SOS.fixRaceMs, null);
    if (!loc) return;
    const at = loc.timestamp > 0 ? loc.timestamp : Date.now();
    const fix: Fix = { lat: loc.coords.latitude, lng: loc.coords.longitude, acc: loc.coords.accuracy ?? null, at };
    const known = useTracking.getState().lastFix;
    if (known && known.at >= at) return; // nothing newer than what we have
    // Sent with its real time: the server's monotonic guard decides whether it's "last position".
    await enqueuePoints(
      [{ id: newId(), lat: fix.lat, lng: fix.lng, accuracy: fix.acc, battery, recordedAt: new Date(at).toISOString() }],
      "SOS",
    );
    useTracking.getState().setLastFix(fix);
    await kv.set("fix.last", fix);
    void flushUrgent();
  } catch (e) {
    log.debug("sos: quick fix failed", e);
  }
}

/**
 * Primary SOS entry point. The store is updated synchronously (before the first await), so a caller can
 * navigate right after calling it without awaiting. Double trigger returns the open incident.
 */
export async function triggerSos(opts: TriggerOptions = {}): Promise<LocalIncident> {
  const existing = current();
  if (isSosOpen(existing)) {
    log.warn("sos: double trigger prevented");
    return existing;
  }

  const nowMs = Date.now();
  const id = newId();
  const triggeredAt = new Date(nowMs).toISOString();
  const machine = sosReducer({ phase: "IDLE", status: null, serverAcked: false, graceUntil: null }, { type: "TRIGGER" });
  const local: LocalIncident = {
    id,
    status: machine.status,
    phase: machine.phase === "IDLE" ? "QUEUED" : machine.phase,
    triggeredAt,
    graceUntil: null,
    localGraceUntil: nowMs + SOS.graceMs,
    serverAcked: false,
    events: [],
    notifications: [],
    smsOpened: false,
    fallback: null,
    battery: null,
    outcome: null,
  };

  // 1. Synchronous: store, feedback. Nothing above this line awaits.
  clearTimers();
  unhookAppState(); // the previous SOS is over (double trigger returned above)
  useIncident.getState().setCurrent(local);
  announceIncidentStatus("QUEUED");
  startVibration();
  void syncOngoingNotification(); // "Sending SOS…" + Cancel (never "active" during the cancel window)
  const offlineAtTrigger = isKnownOffline(useConnectivity.getState());
  const memFix = freshFix(useTracking.getState().lastFix, nowMs);

  // 2. Bounded context reads (battery, persisted fix): capped, never GPS/FGS.
  const [battery, kvFix] = await Promise.all([
    withTimeout(readBattery(), SOS.batteryRaceMs, null),
    memFix ? Promise.resolve(null) : withTimeout(kv.get<Fix>("fix.last"), SOS.batteryRaceMs, null),
  ]);
  const fix = memFix ?? freshFix(kvFix, Date.now());
  if (current()?.id === id) useIncident.getState().patchCurrent({ battery });

  const body: IncidentIn = {
    id,
    lat: fix?.lat ?? null,
    lng: fix?.lng ?? null,
    accuracy: fix?.acc ?? null,
    battery,
    fixAt: fix ? new Date(fix.at).toISOString() : null,
    triggeredAt,
    trigger: opts.trigger ?? "APP_BUTTON",
  };

  // 3. Persist first (outbox row + kv incident.current in one transaction).
  try {
    await enqueueIncident(body, { kv: [{ key: "incident.current", value: current() ?? local }] });
  } catch (err) {
    log.error("sos: enqueue failed", err);
    requestSmsFallback("ENQUEUE_FAILED");
    void ensureMode("SOS");
    return current() ?? local;
  }

  // 4. Send now, keep retrying on the schedule.
  retryStep = 0;
  void flushUrgent();

  // 5. Background: FGS + a quick fix. Never awaited by the trigger.
  void ensureMode("SOS");
  if (!fix) void quickFixInBackground(battery);

  // 6. Fallback triggers.
  hookAppState();
  if (offlineAtTrigger) requestSmsFallback("OFFLINE");
  else {
    const c = current();
    if (c && c.id === id && !c.serverAcked) scheduleFallbackTimer(c);
  }

  return current() ?? local;
}

/** Called by the countdown UI when it reaches 0. Advances only a server-acked PENDING. */
export function onCountdownElapsed(): void {
  dispatch({ type: "GRACE_EXPIRED" });
}

// ───────────────────────────── cancel / I'm safe ─────────────────────────────

export type CancelOutcome = "cancelled" | "late" | "pending";

function cancelOutcomeOf(c: LocalIncident | null): CancelOutcome {
  if (!c || c.phase === "CANCELLED" || c.phase === "CANCELLED_LOCAL") return "cancelled";
  if (c.phase === "RESOLVED") return "late";
  return "pending";
}

async function queueCancelAndFlush(incidentId: string): Promise<void> {
  try {
    await enqueueCancel(incidentId);
  } catch (e) {
    log.error("sos: cancel enqueue failed", e);
  }
  retryStep = 0;
  await flushUrgent();
}

/**
 * Cancel during the countdown. Unsent → dropped locally (nothing left the phone). Otherwise a cancel row is
 * queued and sent urgently; returns "pending" until the server confirms (never claims "cancelled" on a failure).
 */
export async function cancelSos(): Promise<{ outcome: CancelOutcome }> {
  const c = current();
  if (!c || isTerminalPhase(c.phase)) return { outcome: cancelOutcomeOf(c) };
  stopVibration();
  if (fallbackTimer) clearTimeout(fallbackTimer);
  fallbackTimer = null;

  if (c.phase !== "CANCEL_QUEUED") {
    const dropped = !c.serverAcked && (await dropIfUnsent(c.id).catch(() => false));
    if (dropped) {
      log.info("sos: dropped before it left the phone");
      dispatch({ type: "CANCEL_REQUESTED", hasLeftPhone: false });
      return { outcome: "cancelled" };
    }
    dispatch({ type: "CANCEL_REQUESTED", hasLeftPhone: true });
  }
  await queueCancelAndFlush(current()?.id ?? c.id);
  return { outcome: cancelOutcomeOf(current()) };
}

/** "I'm safe" during ACTIVE+ (2-step confirm in the UI). Returns "pending" while offline (queued). */
export async function markUserSafe(): Promise<{ outcome: "safe" | "pending" }> {
  const c = current();
  if (!c || isTerminalPhase(c.phase)) return { outcome: "safe" };
  stopVibration();
  if (c.phase !== "CANCEL_QUEUED") dispatch({ type: "CANCEL_REQUESTED", hasLeftPhone: true });
  await queueCancelAndFlush(current()?.id ?? c.id);
  const after = current();
  return { outcome: !after || isTerminalPhase(after.phase) ? "safe" : "pending" };
}

// ───────────────────────────── server reconciliation ─────────────────────────────

function mergeEvents(a: IncidentEventDTO[], b: IncidentEventDTO[]): IncidentEventDTO[] {
  const byId = new Map<number, IncidentEventDTO>();
  for (const e of [...a, ...b]) byId.set(e.id, e);
  return [...byId.values()].sort((x, y) => Date.parse(x.at) - Date.parse(y.at) || x.id - y.id);
}

function fromServer(s: IncidentDetailDTO): LocalIncident {
  return {
    id: s.id,
    status: s.status,
    phase: s.status,
    triggeredAt: s.triggeredAt,
    graceUntil: s.graceUntil,
    localGraceUntil: serverIsoToLocalMs(s.graceUntil),
    serverAcked: true,
    events: s.events ?? [],
    notifications: s.notifications ?? [],
    smsOpened: false,
    fallback: null,
    battery: null,
    outcome: s.outcome ?? null,
  };
}

let refreshing: Promise<LocalIncident | null> | null = null;

/**
 * Read-only status refresh: GET /incidents/current and patch the local incident. Never replaces a newer
 * local SOS with an older/closed server record, never resurrects a closed one, never starts tracking for a
 * closed incident. Single-flight. Never throws.
 */
export function refreshIncident(): Promise<LocalIncident | null> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    let server: IncidentDetailDTO | null;
    try {
      server = await getCurrentIncident();
    } catch (e) {
      log.debug("sos: status refresh failed", e);
      return current();
    }
    const local = current();

    if (!server) {
      // Nothing open or recently closed on the server: an acked local SOS was closed while we were away.
      if (isSosOpen(local) && local.serverAcked) dispatch({ type: "SERVER_UPDATE", status: "RESOLVED" });
      return current();
    }

    if (!isSosOpen(local)) {
      // Adopt only an OPEN server incident (phone restarted mid-SOS); never resurrect a closed one.
      if (isOpenStatus(server.status)) {
        useIncident.getState().setCurrent(fromServer(server));
        void persist();
        void syncOngoingNotification();
        void ensureMode("SOS");
        scheduleGraceTimer();
        announceIncidentStatus(server.status);
      }
      return current();
    }

    if (server.id !== local.id) return local; // previous incident (closed < 10 min ago) or a fold not yet acked

    dispatch(
      { type: "SERVER_UPDATE", status: server.status, graceUntil: server.graceUntil },
      {
        events: mergeEvents(local.events, server.events ?? []),
        notifications: server.notifications ?? local.notifications,
        outcome: server.outcome ?? local.outcome ?? null,
      },
    );
    return current();
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

let restorePromise: Promise<LocalIncident | null> | null = null;

/**
 * Cold-boot restoration. Runs once per JS runtime (later calls only refresh the status):
 * resume an unsent/cancelling SOS from kv, re-assert SOS tracking only if it isn't already running, then reconcile.
 */
export function restoreSos(): Promise<LocalIncident | null> {
  if (restorePromise) return refreshIncident();
  restorePromise = (async () => {
    try {
      const saved = await kv.get<LocalIncident>("incident.current");
      if (saved && !isTerminalPhase(saved.phase)) {
        const mem = current();
        if (!mem || mem.id === saved.id || isTerminalPhase(mem.phase)) {
          useIncident.getState().setCurrent(mem && mem.id === saved.id ? { ...saved, ...mem } : saved);
        }
        void ensureMode("SOS");
        void syncOngoingNotification();
        if (needsUrgentFlush(current())) {
          retryStep = 0;
          void flushUrgent();
        }
        scheduleGraceTimer();
        const c = current();
        if (c && !c.serverAcked && !c.fallback) scheduleFallbackTimer(c);
        if (c?.fallback && !c.fallback.autoOpened && AUTO_OPEN_SMS[c.fallback.reason]) hookAppState();
      }
    } catch (e) {
      log.error("sos: restore from kv failed", e);
    }
    return refreshIncident();
  })();
  return restorePromise;
}

// ───────────────────────────── realtime ─────────────────────────────

/** Socket `incident:update` (`{id, status, lastEvent}`; pre- servers send `event`). */
export function applyIncidentUpdate(data: IncidentUpdateEvent): void {
  const c = current();
  if (!c || !data || c.id !== data.id) return;
  const ev = data.lastEvent ?? data.event ?? null;
  dispatch({ type: "SERVER_UPDATE", status: data.status }, ev ? { events: mergeEvents(c.events, [ev]) } : {});
  if (ev?.type === "NO_GUARDIAN_REACHABLE") requestSmsFallback("NO_GUARDIANS");
}

/** Socket `notification:update`: upsert the delivery row by notification id, then guardian id. */
export function applyNotificationUpdate(data: NotificationUpdateEvent): void {
  const c = current();
  const n = data?.notification;
  if (!c || !n || c.id !== data.incidentId) return;
  const list = c.notifications ?? [];
  const idx = list.findIndex((x) => x.id === n.id || x.guardianId === n.guardianId);
  const next = idx >= 0 ? list.map((x, i) => (i === idx ? n : x)) : [...list, n];
  patch({ notifications: next });
}

// ───────────────────────────── test seam ─────────────────────────────

/** Test seam only. */
export const __testing = {
  reset(): void {
    clearTimers();
    unhookAppState();
    restorePromise = null;
    refreshing = null;
    persistChain = Promise.resolve();
  },
  persisted: () => persistChain,
  handleOutboxEvent,
};
