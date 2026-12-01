// Xiaomi / HyperOS specifics.
import * as IntentLauncher from "expo-intent-launcher";
import { Platform } from "react-native";
import { openAppSettings, tryInOrder, APP_PACKAGE } from "./settingsLinks";

const XIAOMI = /xiaomi|redmi|poco/i;

/** Manufacturer or brand is Xiaomi / Redmi / POCO (the POCO X6 Neo reports Manufacturer "Xiaomi", Brand "POCO" ⚠️ verify). */
export function isXiaomi(): boolean {
  if (Platform.OS !== "android") return false;
  const c = Platform.constants;
  return XIAOMI.test(c?.Manufacturer ?? "") || XIAOMI.test(c?.Brand ?? "");
}

/**
 * ⚠️ UNVERIFIED on HyperOS 2 (Android 15): component names come from MIUI and community lists.
 * A missing or non-exported activity makes startActivityAsync reject (ActivityNotFound / SecurityException),
 * which moves us to the next candidate.
 */
export const AUTOSTART_CANDIDATES = [
  { packageName: "com.miui.securitycenter", className: "com.miui.permcenter.autostart.AutoStartManagementActivity" },
  // MIUI/HyperOS per-app "App info" page from Security (has an Autostart toggle on many builds).
  {
    packageName: "com.miui.securitycenter",
    className: "com.miui.appmanager.ApplicationsDetailsActivity",
    extra: { package_name: APP_PACKAGE, "miui.intent.extra.PACKAGE_NAME": APP_PACKAGE },
  },
] as const;

/**
 * Opens the HyperOS Autostart screen. Resolves `true` if an OEM screen opened,
 * `false` if we had to fall back to the generic app details page (or the device is not a Xiaomi).
 */
export async function openAutostartSettings(): Promise<boolean> {
  if (isXiaomi()) {
    const idx = await tryInOrder(
      AUTOSTART_CANDIDATES.map((c) => ({
        name: `${c.packageName}/${c.className}`,
        run: () =>
          IntentLauncher.startActivityAsync("android.intent.action.MAIN", {
            packageName: c.packageName,
            className: c.className,
            ...("extra" in c ? { extra: { ...c.extra } } : {}),
          }),
      })),
    );
    if (idx >= 0) return true;
  }
  await openAppSettings();
  return false;
}
