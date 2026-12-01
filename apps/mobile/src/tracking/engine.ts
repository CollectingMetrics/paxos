// Tracking engine lifecycle & mode resolution.
import * as Location from "expo-location";
import type { TrackingMode } from "../api/types";
import { kv } from "../db/kv";
import { log } from "../lib/log";
import { syncOngoingNotification } from "../notifications/ongoing";
import { useTracking } from "../store/tracking";
import { LOCATION_TASK } from "../tasks/names";
import { TRACKING } from "../config";
import { HEARTBEAT_TASK, heartbeatOptions, optionsFor, SOS_STEADY_OPTIONS } from "./modes";

// ---- SOS accuracy tier ---------------------------------------------------------------------------
// Highest for the first `TRACKING.sos.highestAccuracyForMs` of an SOS, then High. `sosSince` survives a
// headless restart via kv; the tier is per JS context (an unknown tier is re-applied once, harmlessly).
let sosSince: number | null = null;
let sosTier: "highest" | "steady" | null = null;

async function sosStartedAt(now: number): Promise<number> {
  if (sosSince === null) {
    const stored = await kv.get<number>("tracking.sosSince");
    sosSince = typeof stored === "number" ? stored : now;
    if (stored === null) await kv.set("tracking.sosSince", sosSince);
  }
  return sosSince;
}

async function clearSosSince(): Promise<void> {
  sosSince = null;
  sosTier = null;
  await kv.del("tracking.sosSince"); // mode changes are rare; one statement
}

/**
 * Called on every location wake (cheap: memory only after the first call). Once the SOS has run past the
 * Highest-accuracy window, restart the main request with `High`. Never throws.
 */
export async function maybeStepDownSosAccuracy(mode: TrackingMode, now = Date.now()): Promise<void> {
  if (mode !== "SOS" || sosTier === "steady") return;
  try {
    const elapsed = now - (await sosStartedAt(now));
    if (elapsed < TRACKING.sos.highestAccuracyForMs) {
      sosTier = "highest";
      return;
    }
    sosTier = "steady";
    await Location.startLocationUpdatesAsync(LOCATION_TASK, SOS_STEADY_OPTIONS);
    log.info("tracking: SOS accuracy stepped down to High");
  } catch (err) {
    sosTier = null; // retry on the next wake
    log.warn("tracking: SOS accuracy step-down failed", err);
  }
}

async function startHeartbeat(mode: Exclude<TrackingMode, "OFF">): Promise<void> {
  try {
    await Location.startLocationUpdatesAsync(HEARTBEAT_TASK, heartbeatOptions(mode));
  } catch (err) {
    // The main request still runs; only the "standing still" refresh is lost. reconcile retries.
    log.warn("tracking: heartbeat start failed", err);
  }
}

async function stopHeartbeat(): Promise<void> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(HEARTBEAT_TASK)) {
      await Location.stopLocationUpdatesAsync(HEARTBEAT_TASK);
    }
  } catch (err) {
    log.warn("tracking: heartbeat stop failed", err);
  }
}

/**
 * Apply a tracking mode: starts, reconfigures or stops the location foreground service.
 * Updates kv persistence and the in-memory tracking store.
 */
export async function applyMode(mode: TrackingMode): Promise<void> {
  try {
    if (mode === "OFF") {
      try {
        if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
          await Location.stopLocationUpdatesAsync(LOCATION_TASK);
        }
      } catch (err) {
        log.warn("tracking: main task stop failed", err);
      }
      await stopHeartbeat();
      useTracking.getState().setTaskRunning(false);
    } else {
      let elapsed = 0;
      if (mode === "SOS") {
        const now = Date.now();
        elapsed = now - (await sosStartedAt(now));
        sosTier = elapsed >= TRACKING.sos.highestAccuracyForMs ? "steady" : "highest";
      }
      await Location.startLocationUpdatesAsync(LOCATION_TASK, optionsFor(mode, elapsed));
      await startHeartbeat(mode);
      useTracking.getState().setTaskRunning(true);
    }
    if (mode !== "SOS") await clearSosSince();

    await kv.set("tracking.mode", mode);
    useTracking.getState().setMode(mode);
    log.info(`tracking: applied mode ${mode} (fgs: ${mode !== "OFF"})`);

    // /04: the ongoing notification follows the SOS phase / share / session, not the tracking mode.
    // SOS mode starts during the cancel window, so it must not post "SOS active" itself.
    void syncOngoingNotification();
  } catch (err) {
    log.warn(`tracking: failed to apply mode ${mode}`, err);
    throw err;
  }
}

let modeChain: Promise<void> = Promise.resolve();
let desiredMode: TrackingMode | null = null;

/**
 * Apply `mode` only when it differs from what is running (or the task died). Calls are serialised so a
 * burst of callers (SOS trigger, restore, poll) never restarts the location request more than once.
 * Never throws (errors are logged; `reconcile` on the next foreground retries).
 */
export function ensureMode(mode: TrackingMode): Promise<void> {
  desiredMode = mode;
  modeChain = modeChain.then(async () => {
    if (desiredMode !== mode) return; // superseded by a newer call
    const s = useTracking.getState();
    if (s.mode === mode && (mode === "OFF" || s.taskRunning)) return;
    try {
      await applyMode(mode);
    } catch {
      /* logged by applyMode */
    }
  });
  return modeChain;
}

export interface ModeResolutionContext {
  localIncidentOpen?: boolean;
  serverMode?: TrackingMode | null;
  shareActive?: boolean;
}

/**
 * Pure mode resolution
 * 1. SOS if local incident is non-terminal or unsent
 * 2. Last server mode from /locations response
 * 3. SHARING if active unexpired share exists
 * 4. OFF otherwise
 */
export function resolveMode(ctx: ModeResolutionContext): TrackingMode {
  if (ctx.localIncidentOpen) return "SOS";
  if (ctx.serverMode && ctx.serverMode !== "OFF") return ctx.serverMode;
  if (ctx.shareActive) return "SHARING";
  return "OFF";
}

/**
 * Reconciles actual location task status against kv state.
 * Called on app foreground (AppState active). Restarts tracking if killed by HyperOS.
 */
export async function reconcile(): Promise<void> {
  try {
    const persistedMode = (await kv.get<TrackingMode>("tracking.mode")) ?? "OFF";
    const isRunning = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);

    if (persistedMode !== "OFF" && !isRunning) {
      log.warn(`tracking: task died in background, restarting mode ${persistedMode}`);
      const restarts = (await kv.get<number>("health.taskRestarts")) ?? 0;
      await kv.set("health.taskRestarts", restarts + 1);
      await applyMode(persistedMode);
    } else if (persistedMode === "OFF" && isRunning) {
      log.info("tracking: stopping orphaned location task");
      try {
        await Location.stopLocationUpdatesAsync(LOCATION_TASK);
      } catch (err) {
        log.warn("tracking: stop orphaned main task failed", err);
      }
      await stopHeartbeat();
      useTracking.getState().setTaskRunning(false);
    } else {
      if (persistedMode !== "OFF" && !(await Location.hasStartedLocationUpdatesAsync(HEARTBEAT_TASK))) {
        await startHeartbeat(persistedMode);
      }
      useTracking.getState().setTaskRunning(isRunning);
    }
  } catch (err) {
    log.error("tracking: reconcile failed", err);
  }
}
