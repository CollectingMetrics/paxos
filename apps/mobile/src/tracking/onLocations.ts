// Background location task payload handler.
// Invoked by the LOCATION_TASK (main request) and the HEARTBEAT_TASK (watchdog) inside expo-task-manager.
//
// A wake used to cost ~18 SQLite statements. Now: mode and last fix come from memory (store) when known,
// the "last wake" health stamp is written at most every 30 s, the user id is passed into the outbox, and the
// mode is passed into flush (see outbox/flush.ts and outbox/repo.ts for the rest).
import * as Battery from "expo-battery";
import type { LocationObject } from "expo-location";
import * as TaskManager from "expo-task-manager";
import type { TaskManagerError } from "expo-task-manager";
import type { LocationPointIn, TrackingMode } from "../api/types";
import { getUserId } from "../auth/session";
import { OUTBOX, TRACKING } from "../config";
import { kv } from "../db/kv";
import { newId } from "../lib/ids";
import { log } from "../lib/log";
import { enqueuePoints, flush } from "../outbox";
import { isSosOpen, useIncident, type LocalIncident } from "../store/incident";
import { useTracking, type Fix } from "../store/tracking";
import { applyMode, maybeStepDownSosAccuracy } from "./engine";
import { HEARTBEAT_TASK } from "./modes";

interface TaskPayload {
  locations?: LocationObject[];
}

export type WakeSource = "main" | "heartbeat";

/** The Health screen only needs "the task is alive"; a 30 s resolution is plenty. */
const WAKE_STAMP_EVERY_MS = 30_000;
let wakeStampedAt = -Infinity;

/** A heartbeat fix is only kept when the main request has been quiet for this share of the heartbeat period. */
const HEARTBEAT_FRESH_RATIO = 0.8;

async function currentMode(): Promise<TrackingMode> {
  // The store is hydrated at boot and set by applyMode; "OFF" while we are receiving fixes means "not hydrated
  // in this (headless) context yet" → ask kv once.
  const mem = useTracking.getState().mode;
  if (mem !== "OFF") return mem;
  return (await kv.get<TrackingMode>("tracking.mode")) ?? "SHARING";
}

async function lastKnownFix(): Promise<Fix | null> {
  return useTracking.getState().lastFix ?? (await kv.get<Fix>("fix.last"));
}

// Main and heartbeat wakes can overlap; serialise them so the duplicate/backwards filter sees the latest fix.
let chain: Promise<void> = Promise.resolve();

export function handleLocationTask(
  data: unknown,
  error: TaskManagerError | null,
  source: WakeSource = "main",
): Promise<void> {
  const run = chain.then(() => ingest(data, error, source));
  chain = run.catch(() => undefined);
  return run;
}

async function ingest(data: unknown, error: TaskManagerError | null, source: WakeSource): Promise<void> {
  if (error) {
    log.warn("tracking: location task error", source, error.message);
    await kv.set("upload.lastError", { at: Date.now(), message: error.message });
    return;
  }

  const now = Date.now();
  if (now - wakeStampedAt >= WAKE_STAMP_EVERY_MS) {
    wakeStampedAt = now;
    await kv.set("health.lastTaskWakeAt", now);
  }

  const userId = (await getUserId()) ?? (await kv.get<string>("session.userId"));
  if (!userId) {
    log.info("tracking: headless wake with no user, stopping task");
    await applyMode("OFF");
    return;
  }

  const payload = data as TaskPayload | undefined;
  const locations = payload?.locations ?? [];
  if (locations.length === 0) return;

  const mode = await currentMode();
  void maybeStepDownSosAccuracy(mode, now);

  const lastFix = await lastKnownFix();
  if (source === "heartbeat" && lastFix) {
    const period = mode === "SOS" ? TRACKING.sos.heartbeatMs : TRACKING.sharing.heartbeatMs;
    if (now - lastFix.at < period * HEARTBEAT_FRESH_RATIO) return; // moving: the main request is delivering
  }

  // 1. Read battery
  let batteryPct: number | null = null;
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (level >= 0) batteryPct = Math.round(level * 100);
  } catch {
    /* battery read error is non-fatal */
  }

  // 2. Filter fixes
  const maxAcc = mode === "SOS" ? 200 : 100;
  const points: LocationPointIn[] = [];
  let latestFix: Fix | null = null;

  for (const loc of locations) {
    const coords = loc.coords;
    const fixTime = loc.timestamp > 0 ? loc.timestamp : now;
    const prev = latestFix ?? lastFix;

    // Filter duplicate or backwards timestamps
    if (prev && fixTime <= prev.at) continue;

    // Accuracy filter: discard fixes > maxAcc unless > 60s without a fix (keep alive)
    const acc = coords.accuracy ?? null;
    const isStaleFix = !prev || now - prev.at > 60_000;
    if (acc != null && acc > maxAcc && !isStaleFix) {
      continue;
    }

    points.push({
      id: newId(),
      lat: coords.latitude,
      lng: coords.longitude,
      accuracy: acc,
      battery: batteryPct,
      recordedAt: new Date(fixTime).toISOString(),
    });

    latestFix = {
      lat: coords.latitude,
      lng: coords.longitude,
      acc,
      at: fixTime,
    };
  }

  if (points.length > 0) {
    await enqueuePoints(points, mode, { userId, syncCount: false });
    if (latestFix) {
      await kv.set("fix.last", latestFix);
      useTracking.getState().setLastFix(latestFix);
    }
  }

  // 3. Flush outbox within the background task budget
  const flushRes = await flush({ budgetMs: OUTBOX.timeBudgetTaskMs, mode });
  if (flushRes.mode && flushRes.mode !== mode) {
    // If server mode indicates downgrade from SOS to OFF/SHARING, respect it if local SOS isn't pinned
    // Same "is an SOS open" check as everywhere else (phase-based: QUEUED / CANCEL_QUEUED count as open).
    const localIncident = useIncident.getState().current ?? (await kv.get<LocalIncident>("incident.current"));
    if (!isSosOpen(localIncident)) {
      await applyMode(flushRes.mode);
    }
  }
}

// The heartbeat request is registered here. This module is imported by tasks/index.ts at global scope,
// before the router, which is where TaskManager requires task definitions to live.
if (!TaskManager.isTaskDefined(HEARTBEAT_TASK)) {
  TaskManager.defineTask(HEARTBEAT_TASK, async ({ data, error }) => {
    try {
      await handleLocationTask(data, error ?? null, "heartbeat");
    } catch (e) {
      log.error("heartbeat task failed", e);
    }
  });
}
