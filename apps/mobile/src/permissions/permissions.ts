// Permission checks and requests. No React here: callable from bootstrap, engines and screens' actions.
// Rules: never re-prompt in a loop (blocked → Settings), SOS is never blocked by permissions.
import * as Battery from "expo-battery";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import { log } from "../lib/log";
import { singleFlight } from "../lib/mutex";
import { ensureChannels } from "../notifications/channels";
import { usePermissions } from "../store/permissions";
import { loadOemAck, saveOemAck } from "./ackStore";
import { untilForeground } from "./appState";
import { isXiaomi } from "./oem";
import type { OemStep, PermissionsSnapshot, PermState } from "./types";

type PermLike = { status: string; granted?: boolean; canAskAgain?: boolean };

/** expo PermissionResponse → PermState. blocked = denied && !canAskAgain. */
export function toPermState(r: PermLike | null | undefined): PermState {
  if (!r) return "undetermined";
  if (r.granted || r.status === "granted") return "granted";
  if (r.status === "undetermined") return "undetermined";
  return r.canAskAgain === false ? "blocked" : "denied";
}

async function safe<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    log.warn(`permission check failed: ${label}`, e);
    return fallback;
  }
}

const UNKNOWN: PermLike = { status: "undetermined", granted: false, canAskAgain: true };

async function readAll(): Promise<PermissionsSnapshot> {
  const [fg, bg, notif, services, optimised, ack] = await Promise.all([
    safe<Location.LocationPermissionResponse | PermLike>("fg", () => Location.getForegroundPermissionsAsync(), UNKNOWN),
    safe<PermLike>("bg", () => Location.getBackgroundPermissionsAsync(), UNKNOWN),
    safe<PermLike>("notifications", () => Notifications.getPermissionsAsync(), UNKNOWN),
    safe("services", () => Location.hasServicesEnabledAsync(), false),
    safe<boolean | null>("batteryOpt", () => Battery.isBatteryOptimizationEnabledAsync(), null),
    loadOemAck(),
  ]);
  const fgLocation = toPermState(fg);
  const accuracy = (fg as Location.LocationPermissionResponse).android?.accuracy;
  return {
    fgLocation,
    // No android block (non-Android / old module) → treat a grant as precise.
    precise: fgLocation === "granted" && (accuracy === undefined || accuracy === "fine"),
    bgLocation: toPermState(bg),
    notifications: toPermState(notif),
    locationServices: services,
    batteryUnrestricted: optimised === null ? null : !optimised,
    canAskAgain: {
      fgLocation: fg.canAskAgain !== false,
      bgLocation: bg.canAskAgain !== false,
      notifications: notif.canAskAgain !== false,
    },
    batteryAck: ack.batteryAt != null,
    autostartAck: ack.autostartAt != null,
    oemAck: ack,
    isXiaomi: isXiaomi(),
    checkedAt: Date.now(),
  };
}

/** Re-checks everything live and writes store/permissions. Single-flight (AppState + screens may call together). */
async function refresh(): Promise<PermissionsSnapshot> {
  const snap = await readAll();
  usePermissions.getState().setSnapshot(snap);
  return snap;
}

export const checkAll: () => Promise<PermissionsSnapshot> = singleFlight(refresh);

/** Step 1. Shows the system dialog unless blocked (then returns "blocked" without prompting: caller opens Settings). */
export async function requestForegroundLocation(): Promise<PermState> {
  const current = await safe<PermLike>("fg", () => Location.getForegroundPermissionsAsync(), UNKNOWN);
  if (toPermState(current) === "granted" || toPermState(current) === "blocked") {
    await refresh();
    return toPermState(current);
  }
  const res = await safe<PermLike>("fg request", () => Location.requestForegroundPermissionsAsync(), UNKNOWN);
  await refresh();
  return toPermState(res);
}

/**
 * Step 4 ("Allow all the time"). Only asks when foreground is granted; otherwise returns the current
 * background state without prompting. On Android 11+ the request opens the system settings page;
 * we wait until the app is back in the foreground and return the re-read state.
 */
export async function requestBackgroundLocation(): Promise<PermState> {
  const fg = await safe<PermLike>("fg", () => Location.getForegroundPermissionsAsync(), UNKNOWN);
  if (toPermState(fg) !== "granted") {
    const snap = await refresh();
    return snap.bgLocation;
  }
  const current = await safe<PermLike>("bg", () => Location.getBackgroundPermissionsAsync(), UNKNOWN);
  if (toPermState(current) === "granted") {
    await refresh();
    return "granted";
  }
  await safe<PermLike | null>("bg request", () => Location.requestBackgroundPermissionsAsync(), null);
  await untilForeground();
  const snap = await refresh();
  return snap.bgLocation;
}

/** Step 3. Channels must exist first: Android 13+ shows no prompt until one does. */
export async function requestNotifications(): Promise<PermState> {
  await ensureChannels();
  const current = await safe<PermLike>("notifications", () => Notifications.getPermissionsAsync(), UNKNOWN);
  if (toPermState(current) === "granted" || toPermState(current) === "blocked") {
    await refresh();
    return toPermState(current);
  }
  const res = await safe<PermLike>("notifications request", () => Notifications.requestPermissionsAsync(), UNKNOWN);
  await refresh();
  return toPermState(res);
}

/** User "I've done this" for HyperOS battery / autostart (not detectable). Persists and updates the store. */
export async function confirmOemStep(step: OemStep, done = true): Promise<void> {
  const ack = await saveOemAck(step, done);
  usePermissions.getState().setOemAck(ack);
}
