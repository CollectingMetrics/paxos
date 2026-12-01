// Tracking mode configurations.
// Single source of truth for location task options per mode.
import * as Location from "expo-location";
import type { TrackingMode } from "../api/types";
import { TRACKING } from "../config";
import { strings } from "../i18n/strings.en";

export interface ModeOptions {
  accuracy: Location.Accuracy;
  timeInterval: number;
  distanceInterval: number;
  deferredUpdatesInterval: number;
  foregroundService: {
    notificationTitle: string;
    notificationBody: string;
    notificationColor: string;
    killServiceOnDestroy: boolean;
  };
  mayShowUserSettingsDialog: boolean;
}

export const MODE_OPTIONS: Record<Exclude<TrackingMode, "OFF">, ModeOptions> = {
  // Balanced (Wi-Fi/cell assisted) is plenty for a "where is she" share; a distance filter stops wakes
  // while standing still (the heartbeat in tracking/heartbeat.ts keeps the guardian page fresh then).
  SHARING: {
    accuracy: Location.Accuracy.Balanced,
    timeInterval: TRACKING.sharing.timeIntervalMs,
    distanceInterval: TRACKING.sharing.distanceIntervalM,
    deferredUpdatesInterval: 0,
    foregroundService: {
      notificationTitle: strings.notifications.fgs.sharingTitle,
      notificationBody: strings.notifications.fgs.sharingServiceBody,
      notificationColor: "#818cf8",
      killServiceOnDestroy: false,
    },
    mayShowUserSettingsDialog: true,
  },
  // 3 s while moving, nothing while still (the heartbeat forces a fix every 15 s), Highest for the first
  // 2 minutes then SOS_STEADY_OPTIONS (High).
  SOS: {
    accuracy: Location.Accuracy.Highest,
    timeInterval: TRACKING.sos.timeIntervalMs,
    distanceInterval: TRACKING.sos.distanceIntervalM,
    deferredUpdatesInterval: 0,
    foregroundService: {
      // Set once when the service starts (also during the cancel window), so it never claims "sent".
      notificationTitle: strings.notifications.fgs.sosServiceTitle,
      notificationBody: strings.notifications.fgs.sosServiceBody,
      notificationColor: "#d61f45",
      killServiceOnDestroy: false,
    },
    mayShowUserSettingsDialog: true,
  },
};

/** SOS after `TRACKING.sos.highestAccuracyForMs`: same cadence, `High` accuracy. */
export const SOS_STEADY_OPTIONS: ModeOptions = { ...MODE_OPTIONS.SOS, accuracy: Location.Accuracy.High };

/** Location options for `mode`; for SOS, `sosElapsedMs` (time since the SOS began) picks the accuracy tier. */
export function optionsFor(mode: Exclude<TrackingMode, "OFF">, sosElapsedMs = 0): ModeOptions {
  if (mode === "SOS" && sosElapsedMs >= TRACKING.sos.highestAccuracyForMs) return SOS_STEADY_OPTIONS;
  return MODE_OPTIONS[mode];
}

/**
 * watchdog. The distance filters above mean a phone standing still produces no fixes at all, so a second,
 * unfiltered request on its own task wakes the same handler at least every `heartbeatMs`. It is native (not a JS
 * timer), so it keeps working with the screen locked and the app in the background, under the main task's
 * foreground service (no second notification). Never rename: Android restarts tasks by name.
 */
export const HEARTBEAT_TASK = "safetrack.location-heartbeat";

export function heartbeatOptions(mode: Exclude<TrackingMode, "OFF">): Location.LocationTaskOptions {
  const cfg = mode === "SOS" ? TRACKING.sos : TRACKING.sharing;
  return {
    accuracy: mode === "SOS" ? Location.Accuracy.High : Location.Accuracy.Balanced,
    timeInterval: cfg.heartbeatMs,
    distanceInterval: 0,
    deferredUpdatesInterval: 0,
    mayShowUserSettingsDialog: false,
  };
}
