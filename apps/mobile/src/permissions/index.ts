// Public API of src/permissions. Screens and other modules import from here only.
import { AppState } from "react-native";
import { log } from "../lib/log";
import { checkAll } from "./permissions";

export type { OemAck, OemStep, PermissionsSnapshot, PermState } from "./types";
export {
  checkAll,
  confirmOemStep,
  requestBackgroundLocation,
  requestForegroundLocation,
  requestNotifications,
  toPermState,
} from "./permissions";
export {
  enableLocationServices,
  openAppSettings,
  openBatterySettings,
  openLocationServicesSettings,
  openNotificationSettings,
} from "./settingsLinks";
export { isXiaomi, openAutostartSettings } from "./oem";
export { awaitReturnFromSettings } from "./appState";

/**
 * Re-runs checkAll every time the app returns to the foreground (returning from
 * Settings auto-advances onboarding and updates Home/Health). Call once from bootstrap; returns unsubscribe.
 */
export function subscribePermissionRecheck(): () => void {
  let last = AppState.currentState;
  const sub = AppState.addEventListener("change", (next) => {
    if (next === "active" && last !== "active") {
      checkAll().catch((e) => log.warn("permission recheck failed", e));
    }
    last = next;
  });
  return () => sub.remove();
}
