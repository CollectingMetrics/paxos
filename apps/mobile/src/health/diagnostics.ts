// System Health and Safety Check Diagnostics.
import * as Battery from "expo-battery";
import Constants from "expo-constants";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import { ping } from "../api/health";
import { API_URL, IS_TESTING_BUILD } from "../config";
import { maskPhone, strings, t, tn } from "../i18n";
import { count as getOutboxCount } from "../outbox";
import { useConnectivity } from "../store/connectivity";
import { useGuardians } from "../store/guardians";
import { useIncident } from "../store/incident";
import { useSession } from "../store/session";
import { useTracking } from "../store/tracking";
import { LOCATION_TASK } from "../tasks/names";
import { standaloneAdapter } from "../testing/standaloneAdapter";
import type { SafetyStatus } from "../ui/SafetyStatusBar";

export interface DiagnosticItem {
  id: string;
  icon: string;
  label: string;
  value: string;
  ok: boolean;
  warning?: boolean;
  fixAction?: "open_settings" | "request_location" | "request_notifications" | "open_guardians" | "retry_health" | "open_battery_settings";
}

export interface DiagnosticsReport {
  overall: SafetyStatus;
  items: DiagnosticItem[];
  timestamp: string;
}

export interface DiagnosticsOptions {
  /**
 * Skip the /health request when the answer is already known: the live socket is connected (server is
 * up) or NetInfo knows the phone is offline (server unreachable). The Health screen omits it (always pings).
 */
  quick?: boolean;
}

async function serverReachability(quick: boolean): Promise<{ ok: boolean; latencyMs: number | null }> {
  if (IS_TESTING_BUILD) {
    const res = standaloneAdapter.getReachability();
    useConnectivity.getState().setServer(res.ok, res.latencyMs);
    return res;
  }
  const c = useConnectivity.getState();
  if (quick && c.socket === "on") return { ok: true, latencyMs: c.serverLatencyMs };
  // Only skip the ping when there is no network at all; the NetInfo internet probe can be wrong.
  if (quick && c.isConnected === false) return { ok: false, latencyMs: null };
  const r = await ping().catch(() => ({ ok: false, latencyMs: 0 }));
  useConnectivity.getState().setServer(r.ok, r.ok ? r.latencyMs : null);
  return r;
}

/** Host part of the API URL (developer builds only; never shown in release). */
function apiHost(): string {
  try {
    return new URL(API_URL).host;
  } catch {
    return API_URL;
  }
}

/**
 * Runs the Safety check. every label/value comes from strings.en.ts `health`, in sentence
 * case, with the phone number masked.
 */
export async function runDiagnostics(opts: DiagnosticsOptions = {}): Promise<DiagnosticsReport> {
  const items: DiagnosticItem[] = [];

  // Run all independent checks concurrently
  const [
    pingResult,
    fgPerm,
    bgPerm,
    gpsServices,
    notifPerm,
    batteryOptEnabled,
    fgsRunning,
    outboxResult,
    batteryLevelRaw,
  ] = await Promise.all([
    serverReachability(!!opts.quick),
    Location.getForegroundPermissionsAsync().catch(() => null),
    Location.getBackgroundPermissionsAsync().catch(() => null),
    Location.hasServicesEnabledAsync().catch(() => false),
    Notifications.getPermissionsAsync().catch(() => null),
    Battery.isBatteryOptimizationEnabledAsync().catch(() => null),
    Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false),
    getOutboxCount().catch(() => ({ points: 0, incidents: 0, cancels: 0, shareEnds: 0 })),
    Battery.getBatteryLevelAsync().catch(() => -1),
  ]);

  const R = strings.health.rows;

  // 1. Server
  const serverOk = pingResult.ok;
  items.push({
    id: "server",
    icon: "server",
    label: R.server.label,
    value: serverOk
      ? pingResult.latencyMs != null
        ? t("health.rows.server.ok", { ms: pingResult.latencyMs })
        : R.server.okNoLatency
      : R.server.problem,
    ok: serverOk,
    warning: !serverOk,
    fixAction: !serverOk ? "retry_health" : undefined,
  });

  // 2. Account (masked phone, never the full number)
  const session = useSession.getState();
  const signedIn = session.status === "signedIn";
  const phone = maskPhone(session.user?.phone);
  items.push({
    id: "account",
    icon: "account-check",
    label: R.account.label,
    value: signedIn
      ? phone
        ? t("health.rows.account.ok", { phone })
        : R.account.okNoPhone
      : session.signedOutReason === "expired"
        ? R.account.problem
        : R.account.signedOut,
    ok: signedIn,
    warning: !signedIn,
  });

  // 3. Location permission + precision
  const fgFine = (fgPerm as unknown as { android?: { accuracy?: string } })?.android?.accuracy === "fine";
  const locFgOk = Boolean(fgPerm?.granted && fgFine);
  items.push({
    id: "loc_fg",
    icon: "crosshairs-gps",
    label: R.location.label,
    value: fgPerm?.granted ? (fgFine ? R.location.precise : R.location.approximate) : R.location.off,
    ok: locFgOk,
    warning: !locFgOk,
    fixAction: !locFgOk ? "request_location" : undefined,
  });

  // 4. Background location
  const locBgOk = Boolean(bgPerm?.granted);
  items.push({
    id: "loc_bg",
    icon: "map-marker-radius",
    label: R.background.label,
    value: locBgOk ? R.background.ok : R.background.problem,
    ok: locBgOk,
    warning: !locBgOk,
    fixAction: !locBgOk ? "open_settings" : undefined,
  });

  // 5. Location services (GPS)
  const gpsOk = Boolean(gpsServices);
  items.push({
    id: "gps_services",
    icon: "crosshairs",
    label: R.gps.label,
    value: gpsOk ? R.gps.ok : R.gps.problem,
    ok: gpsOk,
    warning: !gpsOk,
    fixAction: !gpsOk ? "open_settings" : undefined,
  });

  // 6. Notifications
  const notifOk = Boolean(notifPerm?.granted);
  items.push({
    id: "notifications",
    icon: "bell-outline",
    label: R.notifications.label,
    value: notifOk ? R.notifications.ok : R.notifications.problem,
    ok: notifOk,
    warning: !notifOk,
    fixAction: !notifOk ? "request_notifications" : undefined,
  });

  // 7. Battery optimisation
  const batteryUnrestricted = batteryOptEnabled !== null ? !batteryOptEnabled : false;
  items.push({
    id: "battery_opt",
    icon: "battery-heart-variant",
    label: R.battery.label,
    value: batteryUnrestricted ? R.battery.ok : R.battery.problem,
    ok: batteryUnrestricted,
    warning: !batteryUnrestricted,
    fixAction: !batteryUnrestricted ? "open_battery_settings" : undefined,
  });

  // 8. Background tracking service
  const mode = useTracking.getState().mode;
  items.push({
    id: "tracking_fgs",
    icon: "satellite-uplink",
    label: R.tracking.label,
    value:
      mode === "OFF"
        ? R.tracking.off
        : !fgsRunning
          ? R.tracking.problem
          : mode === "SOS"
            ? R.tracking.runningSos
            : R.tracking.runningSharing,
    ok: mode === "OFF" || fgsRunning,
    warning: mode !== "OFF" && !fgsRunning,
  });

  // 9. Pending queue
  const pendingTotal = outboxResult.points + outboxResult.incidents + outboxResult.cancels + outboxResult.shareEnds;
  items.push({
    id: "outbox",
    icon: "tray-full",
    label: R.queue.label,
    value: pendingTotal === 0 ? R.queue.ok : tn("health.rows.queue.problem", pendingTotal),
    ok: pendingTotal < 50,
    warning: pendingTotal >= 50,
  });

  // 10. Guardians
  const guardians = useGuardians.getState().guardians;
  const linked = guardians.filter((g) => g.linked).length;
  items.push({
    id: "guardians",
    icon: "account-group",
    label: R.guardians.label,
    value:
      guardians.length === 0
        ? R.guardians.none
        : linked === 0
          ? R.guardians.problem
          : t("health.rows.guardians.ok", { linked, total: guardians.length }),
    ok: linked > 0,
    warning: linked === 0,
    fixAction: linked === 0 ? "open_guardians" : undefined,
  });

  // 11. Phone battery
  const batteryLevel = batteryLevelRaw >= 0 ? Math.round(batteryLevelRaw * 100) : -1;
  const lowBattery = batteryLevel <= 15 && batteryLevel !== -1;
  items.push({
    id: "battery_level",
    icon: "battery",
    label: R.phoneBattery.label,
    value:
      batteryLevel < 0
        ? R.phoneBattery.unknown
        : t(lowBattery ? "health.rows.phoneBattery.low" : "health.rows.phoneBattery.ok", { battery: batteryLevel }),
    ok: !lowBattery,
    warning: lowBattery,
  });

  // 12. App (the API host only in developer builds; the screen hides this row in release)
  const version = Constants.expoConfig?.version ?? "";
  items.push({
    id: "build",
    icon: "cellphone-cog",
    label: R.app.label,
    value: __DEV__ ? t("health.rows.app.valueDev", { version, apiHost: apiHost() }) : t("health.rows.app.valueRelease", { version }),
    ok: true,
  });

  // Overall status (worst first)
  const O = strings.health.overall;
  const incident = useIncident.getState().current;
  let overall: SafetyStatus;

  if (incident && (incident.phase === "QUEUED" || incident.phase === "PENDING")) {
    overall = { key: "SOS_PENDING", text: O.sosSending };
  } else if (incident && (incident.phase === "ACTIVE" || incident.phase === "ACKNOWLEDGED" || incident.phase === "EN_ROUTE")) {
    overall = { key: "SOS_ACTIVE", text: O.sosActive };
  } else if (!serverOk) {
    overall = { key: "OFFLINE", text: O.offline };
  } else if (!locFgOk || !gpsOk) {
    overall = { key: "PROBLEM_CRITICAL", text: O.locationProblem };
  } else if (!locBgOk || !batteryUnrestricted || linked === 0) {
    const issues = (!locBgOk ? 1 : 0) + (!batteryUnrestricted ? 1 : 0) + (linked === 0 ? 1 : 0);
    overall = { key: "PROBLEM_MINOR", text: O.attention, more: issues > 1 ? issues - 1 : undefined };
  } else if (mode === "SHARING") {
    overall = { key: "SHARING", text: O.sharing };
  } else {
    overall = { key: "READY", text: O.ready };
  }

  return {
    overall,
    items,
    timestamp: new Date().toISOString(),
  };
}
