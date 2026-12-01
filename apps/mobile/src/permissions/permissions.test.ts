import { beforeEach, describe, expect, it, jest } from "@jest/globals";

jest.mock("expo-location", () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getBackgroundPermissionsAsync: jest.fn(),
  requestBackgroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  enableNetworkProviderAsync: jest.fn(),
}));
jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 5, HIGH: 6, MAX: 7 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationHandler: jest.fn(),
  scheduleNotificationAsync: jest.fn(async () => "id"),
}));
jest.mock("expo-intent-launcher", () => ({
  ActivityAction: {
    APPLICATION_DETAILS_SETTINGS: "android.settings.APPLICATION_DETAILS_SETTINGS",
    LOCATION_SOURCE_SETTINGS: "android.settings.LOCATION_SOURCE_SETTINGS",
    APP_NOTIFICATION_SETTINGS: "android.settings.APP_NOTIFICATION_SETTINGS",
    REQUEST_IGNORE_BATTERY_OPTIMIZATIONS: "android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    IGNORE_BATTERY_OPTIMIZATION_SETTINGS: "android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS",
  },
  startActivityAsync: jest.fn(),
}));
jest.mock("expo-battery", () => ({ isBatteryOptimizationEnabledAsync: jest.fn() }));
jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));
const mockDb: { current: TestDb | null } = { current: null };
jest.mock("../db/sqlite", () => {
  const actual = jest.requireActual("../db/sqlite") as object;
  return { ...actual, getDb: jest.fn(async () => mockDb.current) };
});

import { migrate } from "../db/sqlite";
import { openTestDb, type TestDb } from "../db/testing/nodeSqlite";
import * as Battery from "expo-battery";
import * as IntentLauncher from "expo-intent-launcher";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import { AppState, Linking, Platform } from "react-native";
import { usePermissions } from "../store/permissions";
import { __resetOemAckCache } from "./ackStore";
import { __resetChannelsForTests } from "../notifications/channels";
import {
  checkAll,
  confirmOemStep,
  openAutostartSettings,
  openBatterySettings,
  requestBackgroundLocation,
  requestForegroundLocation,
  requestNotifications,
  subscribePermissionRecheck,
  toPermState,
} from "./index";

type AnyMock = jest.Mock<(...args: any[]) => any>;
const m = <T>(f: T) => f as unknown as AnyMock;

const granted = { status: "granted", granted: true, canAskAgain: true, expires: "never" };
const denied = { status: "denied", granted: false, canAskAgain: true, expires: "never" };
const blocked = { status: "denied", granted: false, canAskAgain: false, expires: "never" };
const undetermined = { status: "undetermined", granted: false, canAskAgain: true, expires: "never" };

let platformOS: string;
let constants: Record<string, string>;

beforeEach(async () => {
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  mockDb.current?.close();
  mockDb.current = openTestDb();
  await migrate(mockDb.current);
  jest.clearAllMocks();
  __resetOemAckCache();
  __resetChannelsForTests();
  usePermissions.getState().reset();
  platformOS = "android";
  constants = { Manufacturer: "Xiaomi", Brand: "POCO" };
  jest.replaceProperty(Platform, "OS", platformOS as typeof Platform.OS);
  Object.defineProperty(Platform, "constants", { get: () => constants, configurable: true });
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true, writable: true });

  m(Location.getForegroundPermissionsAsync).mockResolvedValue({ ...granted, android: { accuracy: "fine" } });
  m(Location.getBackgroundPermissionsAsync).mockResolvedValue(undetermined);
  m(Location.hasServicesEnabledAsync).mockResolvedValue(true);
  m(Notifications.getPermissionsAsync).mockResolvedValue(undetermined);
  m(Battery.isBatteryOptimizationEnabledAsync).mockResolvedValue(true);
  m(IntentLauncher.startActivityAsync).mockResolvedValue({ resultCode: 0 });
});

describe("toPermState", () => {
  it("maps expo responses to granted / denied / blocked / undetermined", () => {
    expect(toPermState(granted)).toBe("granted");
    expect(toPermState(denied)).toBe("denied");
    expect(toPermState(blocked)).toBe("blocked");
    expect(toPermState(undetermined)).toBe("undetermined");
    expect(toPermState(null)).toBe("undetermined");
  });
});

describe("checkAll", () => {
  it("builds the snapshot and writes the store", async () => {
    m(Location.getForegroundPermissionsAsync).mockResolvedValue({ ...granted, android: { accuracy: "coarse" } });
    m(Location.getBackgroundPermissionsAsync).mockResolvedValue(blocked);
    m(Notifications.getPermissionsAsync).mockResolvedValue(denied);
    m(Location.hasServicesEnabledAsync).mockResolvedValue(false);
    m(Battery.isBatteryOptimizationEnabledAsync).mockResolvedValue(false);

    const snap = await checkAll();
    expect(snap).toMatchObject({
      fgLocation: "granted",
      precise: false,
      bgLocation: "blocked",
      notifications: "denied",
      locationServices: false,
      batteryUnrestricted: true,
      canAskAgain: { fgLocation: true, bgLocation: false, notifications: true },
      batteryAck: false,
      autostartAck: false,
      isXiaomi: true,
    });
    const s = usePermissions.getState();
    expect(s.bgLocation).toBe("blocked");
    expect(s.precise).toBe(false);
    expect(s.checkedAt).not.toBeNull();
  });

  it("survives a failing native call (battery unknown → null)", async () => {
    m(Battery.isBatteryOptimizationEnabledAsync).mockRejectedValue(new Error("boom"));
    const snap = await checkAll();
    expect(snap.batteryUnrestricted).toBeNull();
    expect(snap.precise).toBe(true);
  });

  it("reflects self-attested OEM steps", async () => {
    await confirmOemStep("battery");
    expect(usePermissions.getState().batteryAck).toBe(true);
    __resetOemAckCache(); // force a reload from storage
    const snap = await checkAll();
    expect(snap.batteryAck).toBe(true);
    expect(snap.autostartAck).toBe(false);
  });
});

describe("requests", () => {
  it("foreground: prompts when undetermined and returns the result", async () => {
    m(Location.getForegroundPermissionsAsync).mockResolvedValue(undetermined);
    m(Location.requestForegroundPermissionsAsync).mockResolvedValue(denied);
    await expect(requestForegroundLocation()).resolves.toBe("denied");
    expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it("foreground: never re-prompts when blocked", async () => {
    m(Location.getForegroundPermissionsAsync).mockResolvedValue(blocked);
    await expect(requestForegroundLocation()).resolves.toBe("blocked");
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("background: not requested until foreground is granted", async () => {
    m(Location.getForegroundPermissionsAsync).mockResolvedValue(denied);
    await expect(requestBackgroundLocation()).resolves.toBe("undetermined");
    expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("background: requested after foreground grant, returns the re-read state", async () => {
    m(Location.requestBackgroundPermissionsAsync).mockImplementation(async () => {
      m(Location.getBackgroundPermissionsAsync).mockResolvedValue(granted);
      return granted;
    });
    await expect(requestBackgroundLocation()).resolves.toBe("granted");
    expect(Location.requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(usePermissions.getState().bgLocation).toBe("granted");
  });

  it("background: waits for the app to come back from Settings before re-reading", async () => {
    const listeners: Array<(s: string) => void> = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation(((_: string, cb: (s: string) => void) => {
      listeners.push(cb);
      return { remove: () => undefined };
    }) as never);
    m(Location.requestBackgroundPermissionsAsync).mockImplementation(async () => {
      (AppState as { currentState: string }).currentState = "background";
      return undetermined;
    });
    const p = requestBackgroundLocation();
    await new Promise((r) => setTimeout(r, 0));
    expect(listeners.length).toBe(1);
    m(Location.getBackgroundPermissionsAsync).mockResolvedValue(granted);
    (AppState as { currentState: string }).currentState = "active";
    listeners[0]("active");
    await expect(p).resolves.toBe("granted");
  });

  it("notifications: creates channels before prompting", async () => {
    m(Notifications.requestPermissionsAsync).mockResolvedValue(granted);
    await expect(requestNotifications()).resolves.toBe("granted");
    const chanOrder = m(Notifications.setNotificationChannelAsync).mock.invocationCallOrder[0];
    const reqOrder = m(Notifications.requestPermissionsAsync).mock.invocationCallOrder[0];
    expect(chanOrder).toBeLessThan(reqOrder);
  });
});

describe("settings links", () => {
  it("battery: REQUEST_IGNORE with package data first", async () => {
    await openBatterySettings();
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledTimes(1);
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", {
      data: "package:com.safetrack.app",
    });
  });

  it("battery: falls back to the list, then app details, then Linking.openSettings", async () => {
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined as never);
    m(IntentLauncher.startActivityAsync).mockRejectedValue(new Error("ActivityNotFound"));
    await openBatterySettings();
    const actions = m(IntentLauncher.startActivityAsync).mock.calls.map((c) => c[0]);
    expect(actions).toEqual([
      "android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
      "android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS",
      "android.settings.APPLICATION_DETAILS_SETTINGS",
    ]);
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it("battery: already exempt → app details (HyperOS battery saver)", async () => {
    m(Battery.isBatteryOptimizationEnabledAsync).mockResolvedValue(false);
    await openBatterySettings();
    expect(m(IntentLauncher.startActivityAsync).mock.calls[0][0]).toBe("android.settings.APPLICATION_DETAILS_SETTINGS");
  });

  it("autostart: returns true when the HyperOS screen opens", async () => {
    await expect(openAutostartSettings()).resolves.toBe(true);
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.intent.action.MAIN", {
      packageName: "com.miui.securitycenter",
      className: "com.miui.permcenter.autostart.AutoStartManagementActivity",
    });
  });

  it("autostart: falls back to app details and returns false", async () => {
    m(IntentLauncher.startActivityAsync).mockImplementation(async (action: string) => {
      if (action === "android.intent.action.MAIN") throw new Error("SecurityException");
      return { resultCode: 0 };
    });
    await expect(openAutostartSettings()).resolves.toBe(false);
    const actions = m(IntentLauncher.startActivityAsync).mock.calls.map((c) => c[0]);
    expect(actions[actions.length - 1]).toBe("android.settings.APPLICATION_DETAILS_SETTINGS");
  });

  it("autostart: non-Xiaomi goes straight to app details and returns false", async () => {
    constants = { Manufacturer: "Google", Brand: "google" };
    await expect(openAutostartSettings()).resolves.toBe(false);
    expect(m(IntentLauncher.startActivityAsync).mock.calls.map((c) => c[0])).toEqual([
      "android.settings.APPLICATION_DETAILS_SETTINGS",
    ]);
  });
});

describe("subscribePermissionRecheck", () => {
  it("re-runs checkAll when the app returns to the foreground", async () => {
    let cb: ((s: string) => void) | undefined;
    const remove = jest.fn();
    jest.spyOn(AppState, "addEventListener").mockImplementation(((_: string, f: (s: string) => void) => {
      cb = f;
      return { remove };
    }) as never);
    const unsub = subscribePermissionRecheck();
    cb!("background");
    expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    cb!("active");
    await new Promise((r) => setTimeout(r, 0));
    expect(Location.getForegroundPermissionsAsync).toHaveBeenCalled();
    unsub();
    expect(remove).toHaveBeenCalled();
  });
});
