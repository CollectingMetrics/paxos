// Tracking engine and mode resolution unit tests.
import { describe, expect, it, jest } from "@jest/globals";

// The engine imports the notification layer; keep expo-notifications (and its Expo Go warning) out.
jest.mock("../notifications/ongoing", () => ({ syncOngoingNotification: jest.fn(async () => undefined) }));
jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));
import * as Location from "expo-location";
import { heartbeatOptions, MODE_OPTIONS, optionsFor } from "./modes";
import { resolveMode } from "./engine";

describe("Tracking Mode Configurations", () => {
  it("SHARING: Balanced, 15 s, 10 m (≤ 15 s between fixes while moving)", () => {
    expect(MODE_OPTIONS.SHARING.accuracy).toBe(Location.Accuracy.Balanced);
    expect(MODE_OPTIONS.SHARING.timeInterval).toBeLessThanOrEqual(15_000);
    expect(MODE_OPTIONS.SHARING.distanceInterval).toBeGreaterThanOrEqual(10);
    expect(MODE_OPTIONS.SHARING.distanceInterval).toBeLessThanOrEqual(20);
    expect(MODE_OPTIONS.SHARING.foregroundService.notificationTitle).toBe("Sharing your live location");
    expect(MODE_OPTIONS.SHARING.foregroundService.killServiceOnDestroy).toBe(false);
  });

  it("SOS: 3 s with a 5 m filter, Highest for the first 2 minutes then High", () => {
    expect(MODE_OPTIONS.SOS.timeInterval).toBe(3_000);
    expect(MODE_OPTIONS.SOS.distanceInterval).toBe(5);
    expect(optionsFor("SOS", 0).accuracy).toBe(Location.Accuracy.Highest);
    expect(optionsFor("SOS", 119_999).accuracy).toBe(Location.Accuracy.Highest);
    expect(optionsFor("SOS", 120_000).accuracy).toBe(Location.Accuracy.High);
    expect(optionsFor("SOS", 120_000).timeInterval).toBe(3_000);
    // The service text is fixed at start (also during the cancel window), so it never says "active"/"sent".
    expect(MODE_OPTIONS.SOS.foregroundService.notificationTitle).toBe("SOS · sharing your live location");
    expect(MODE_OPTIONS.SOS.foregroundService.notificationTitle).not.toMatch(/active|sent|alerted/i);
    expect(MODE_OPTIONS.SOS.foregroundService.killServiceOnDestroy).toBe(false);
  });

  it("heartbeat (watchdog) forces a fix at least every 15 s in SOS, unfiltered by distance", () => {
    const hb = heartbeatOptions("SOS");
    expect(hb.timeInterval).toBeLessThanOrEqual(15_000);
    expect(hb.distanceInterval).toBe(0);
    expect(hb.foregroundService).toBeUndefined(); // rides on the main task's service: no second notification
    expect(heartbeatOptions("SHARING").distanceInterval).toBe(0);
  });
});

describe("resolveMode logic", () => {
  it("prioritizes local open incident to SOS regardless of server mode", () => {
    const mode = resolveMode({
      localIncidentOpen: true,
      serverMode: "SHARING",
      shareActive: false,
    });
    expect(mode).toBe("SOS");
  });

  it("applies server mode when no local incident is open", () => {
    const mode = resolveMode({
      localIncidentOpen: false,
      serverMode: "SHARING",
      shareActive: false,
    });
    expect(mode).toBe("SHARING");
  });

  it("applies SHARING when local share is active and serverMode is OFF", () => {
    const mode = resolveMode({
      localIncidentOpen: false,
      serverMode: "OFF",
      shareActive: true,
    });
    expect(mode).toBe("SHARING");
  });

  it("resolves to OFF when neither incident nor share is active", () => {
    const mode = resolveMode({
      localIncidentOpen: false,
      serverMode: "OFF",
      shareActive: false,
    });
    expect(mode).toBe("OFF");
  });
});
