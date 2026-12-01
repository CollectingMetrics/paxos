// Shared permission types. Pure types: safe to import from stores and the headless task.

/** blocked = denied with canAskAgain=false ("Don't ask again"): only Settings can fix it. */
export type PermState = "granted" | "denied" | "blocked" | "undetermined";

/** HyperOS / OEM steps the user confirms by hand (not detectable): epoch ms when confirmed, null = not confirmed. */
export interface OemAck {
  batteryAt: number | null;
  autostartAt: number | null;
}

export interface PermissionsSnapshot {
  fgLocation: PermState;
  /** true when the foreground grant is precise (android.accuracy === "fine"). false when coarse or not granted. */
  precise: boolean;
  bgLocation: PermState;
  notifications: PermState;
  /** Device location services (GPS / network provider) switched on. */
  locationServices: boolean;
  /**
 * expo-battery isBatteryOptimizationEnabledAsync === false → true. null = unknown (call failed).
 * HyperOS may report this independently of its own "Battery saver → No restrictions" setting.
 */
  batteryUnrestricted: boolean | null;
  canAskAgain: { fgLocation: boolean; bgLocation: boolean; notifications: boolean };
  /** User self-attested "I've done this" for the battery step. */
  batteryAck: boolean;
  /** User self-attested HyperOS Autostart ON. */
  autostartAck: boolean;
  oemAck: OemAck;
  /** Manufacturer/brand matches xiaomi|redmi|poco → show HyperOS-specific copy and steps. */
  isXiaomi: boolean;
  checkedAt: number;
}

export type OemStep = "battery" | "autostart";
