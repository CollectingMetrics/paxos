// Settings deep-links. Every function resolves when the user comes back (expo-intent-launcher
// resolves startActivityAsync from onActivityResult) and never throws: each has a fallback.
// Caller should re-check permissions afterwards (or rely on subscribePermissionRecheck).
import * as Battery from "expo-battery";
import * as IntentLauncher from "expo-intent-launcher";
import * as Location from "expo-location";
import { Linking } from "react-native";
import { log } from "../lib/log";

/** android.package in app.json. */
export const APP_PACKAGE = "com.safetrack.app";
const PACKAGE_URI = `package:${APP_PACKAGE}`;

/** Try each launcher in order; returns the index of the one that worked, or -1. */
export async function tryInOrder(attempts: ReadonlyArray<{ name: string; run: () => Promise<unknown> }>): Promise<number> {
  for (let i = 0; i < attempts.length; i++) {
    try {
      await attempts[i].run();
      return i;
    } catch (e) {
      log.warn(`settings link failed: ${attempts[i].name}`, e);
    }
  }
  return -1;
}

const appDetailsAttempts = [
  {
    name: "APPLICATION_DETAILS_SETTINGS",
    run: () => IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS, { data: PACKAGE_URI }),
  },
  { name: "Linking.openSettings", run: () => Linking.openSettings() },
] as const;

/** App info page ("Permissions", HyperOS "Battery saver", "Autostart" toggles live here). */
export async function openAppSettings(): Promise<void> {
  await tryInOrder(appDetailsAttempts);
}

/** System location on/off page. */
export async function openLocationServicesSettings(): Promise<void> {
  await tryInOrder([
    { name: "LOCATION_SOURCE_SETTINGS", run: () => IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.LOCATION_SOURCE_SETTINGS) },
    ...appDetailsAttempts,
  ]);
}

/**
 * Turn location services on with the Google Play services dialog (expo-location enableNetworkProviderAsync),
 * falling back to the system page. Resolves with the resulting hasServicesEnabledAsync.
 */
export async function enableLocationServices(): Promise<boolean> {
  try {
    await Location.enableNetworkProviderAsync();
  } catch (e) {
    log.info("enableNetworkProvider declined/unavailable, opening settings", e);
    await openLocationServicesSettings();
  }
  try {
    return await Location.hasServicesEnabledAsync();
  } catch {
    return false;
  }
}

/** App notification settings. */
export async function openNotificationSettings(): Promise<void> {
  await tryInOrder([
    {
      name: "APP_NOTIFICATION_SETTINGS",
      run: () =>
        IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.APP_NOTIFICATION_SETTINGS, {
          extra: { "android.provider.extra.APP_PACKAGE": APP_PACKAGE },
        }),
    },
    ...appDetailsAttempts,
  ]);
}

/**
 * Battery optimisation exemption.
 * 1. REQUEST_IGNORE_BATTERY_OPTIMIZATIONS (system "Allow / Deny" dialog; needs the manifest permission, present in app.json)
 * 2. IGNORE_BATTERY_OPTIMIZATION_SETTINGS (list of all apps)
 * 3. App details (HyperOS "Battery saver → No restrictions" lives here)
 * If we are already exempt, skip straight to app details: on HyperOS the remaining step is the OEM battery saver.
 */
export async function openBatterySettings(): Promise<void> {
  let optimised = true;
  try {
    optimised = await Battery.isBatteryOptimizationEnabledAsync();
  } catch (e) {
    log.warn("isBatteryOptimizationEnabledAsync failed", e);
  }
  if (!optimised) {
    await openAppSettings();
    return;
  }
  await tryInOrder([
    {
      name: "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
      run: () => IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, { data: PACKAGE_URI }),
    },
    {
      name: "IGNORE_BATTERY_OPTIMIZATION_SETTINGS",
      run: () => IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
    },
    ...appDetailsAttempts,
  ]);
}
