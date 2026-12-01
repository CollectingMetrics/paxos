import { beforeEach, describe, expect, it, jest } from "@jest/globals";

jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 5, HIGH: 6, MAX: 7 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationHandler: jest.fn(),
  scheduleNotificationAsync: jest.fn(async () => "id"),
  setNotificationCategoryAsync: jest.fn(async () => ({ identifier: "test", actions: [] })),
  registerTaskAsync: jest.fn(async () => null),
  dismissNotificationAsync: jest.fn(async () => null),
  dismissAllNotificationsAsync: jest.fn(async () => null),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
}));

jest.mock("expo-task-manager", () => ({
  isTaskRegisteredAsync: jest.fn(async () => false),
}));

jest.mock("../sos/engine", () => ({
  triggerSos: jest.fn(async () => ({})),
  cancelSos: jest.fn(async () => ({ outcome: "cancelled" })),
  announceIncidentStatus: jest.fn(),
  countdownEndsAt: (c: { localGraceUntil: number | null }) => c.localGraceUntil ?? 0,
}));
jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));
const mockOnboarding = { done: true };
jest.mock("../db/onboarding", () => ({ isOnboardingDone: jest.fn(async () => mockOnboarding.done) }));
jest.mock("../db/hydrate", () => ({ hydrateIncidentFromKv: jest.fn(async () => undefined) }));

import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { cancelSos, triggerSos } from "../sos/engine";
import { useIncident, type LocalIncident } from "../store/incident";
import { useSession } from "../store/session";
import { useTracking } from "../store/tracking";
import { __resetChannelsForTests, channelOf } from "./channels";
import { __resetOngoingForTests, ongoingVariant, syncOngoingNotification } from "./ongoing";
import { CATEGORY_SOS_ACTIVE, canCancelFromNotification } from "./index";
import { __resetProtectForTests } from "./protect";
import {
  ACTION_CANCEL,
  ACTION_SOS,
  CATEGORY_COUNTDOWN,
  CATEGORY_PROTECT,
  dismissProtectNotification,
  ensureChannels,
  handleNotificationTask,
  installNotificationHandler,
  notifyLocal,
  PROTECT_NOTIFICATION_ID,
  registerProtectCategory,
  showProtectNotification,
  showSosCountdownNotification,
} from "./index";
import { fill } from "./local";

type AnyMock = jest.Mock<(...args: any[]) => any>;
const m = <T>(f: T) => f as unknown as AnyMock;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  __resetChannelsForTests();
  __resetProtectForTests();
  __resetOngoingForTests();
  mockOnboarding.done = true;
  useIncident.setState({ current: null });
  useTracking.getState().reset();
  useSession.setState({ status: "signedIn" });
  jest.replaceProperty(Platform, "OS", "android");
});

const inc = (p: Partial<LocalIncident>): LocalIncident => ({
  id: "i1",
  status: null,
  phase: "QUEUED",
  triggeredAt: new Date().toISOString(),
  graceUntil: null,
  localGraceUntil: Date.now() + 5000,
  serverAcked: false,
  events: [],
  notifications: [],
  smsOpened: false,
  ...p,
});
const lastPost = () => {
  const calls = m(Notifications.scheduleNotificationAsync).mock.calls;
  return calls[calls.length - 1]?.[0];
};

describe("ensureChannels", () => {
  it("creates protect / sos / alerts with the settings", async () => {
    await ensureChannels();
    const calls = m(Notifications.setNotificationChannelAsync).mock.calls;
    expect(calls.map((c) => c[0])).toEqual(["protect", "sos", "alerts"]);
    const byId = Object.fromEntries(calls.map((c) => [c[0], c[1]]));
    expect(byId.protect).toMatchObject({ name: "Protection", importance: 5, sound: null, enableVibrate: false, lockscreenVisibility: 1, showBadge: false });
    expect(byId.sos).toMatchObject({ name: "SOS status", importance: 7, vibrationPattern: [0, 400, 200, 400], lockscreenVisibility: 1, bypassDnd: true });
    expect(byId.alerts).toMatchObject({ name: "Tracking alerts", importance: 6 });
  });

  it("is idempotent", async () => {
    await ensureChannels();
    await ensureChannels();
    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledTimes(3);
  });

  it("retries after a failure", async () => {
    m(Notifications.setNotificationChannelAsync).mockRejectedValueOnce(new Error("x"));
    await ensureChannels();
    await ensureChannels();
    expect(m(Notifications.setNotificationChannelAsync).mock.calls.length).toBe(4);
  });
});

describe("notification handler", () => {
  it("shows a banner with sound for sos/alerts, list-only for protect and the ongoing SOS status", async () => {
    installNotificationHandler();
    const handler = m(Notifications.setNotificationHandler).mock.calls[0][0] as Notifications.NotificationHandler;
    const n = (channelId: string, data: object = {}) =>
      ({ date: 0, request: { identifier: "x", content: { data }, trigger: { channelId } } }) as unknown as Notifications.Notification;
    await expect(handler.handleNotification(n("sos"))).resolves.toMatchObject({ shouldShowBanner: true, shouldPlaySound: true });
    await expect(handler.handleNotification(n("protect"))).resolves.toMatchObject({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false });
    await expect(handler.handleNotification(n("sos", { ongoing: true }))).resolves.toMatchObject({ shouldShowBanner: false, shouldPlaySound: false });
  });

  it("channelOf falls back to data.channel", () => {
    const n = { date: 0, request: { identifier: "x", content: { data: { channel: "protect" } }, trigger: null } } as unknown as Notifications.Notification;
    expect(channelOf(n)).toBe("protect");
  });
});

describe("notifyLocal", () => {
  it("posts immediately on the right channel with a stable identifier", async () => {
    await notifyLocal("shareExpired", { until: "18:30" });
    const req = m(Notifications.scheduleNotificationAsync).mock.calls[0][0];
    expect(req).toMatchObject({
      identifier: "share-expired",
      trigger: { channelId: "alerts" },
      content: { title: "Location sharing ended", body: "Your link to 18:30 has expired." },
    });
  });

  it("uses the fallback body when a placeholder value is missing", async () => {
    await notifyLocal("sosClosed");
    const req = m(Notifications.scheduleNotificationAsync).mock.calls[0][0];
    expect(req.content.body).toBe("Your live location link has stopped.");
    expect(req.trigger).toEqual({ channelId: "sos" });
  });

  it("never throws", async () => {
    m(Notifications.scheduleNotificationAsync).mockRejectedValueOnce(new Error("denied"));
    await expect(notifyLocal("signedOut")).resolves.toBeUndefined();
  });

  it("fill tidies missing placeholders", () => {
    expect(fill("Hello {name}.", {})).toBe("Hello.");
  });
});

describe("protect notification", () => {
  it("registers protect (SOS + Open), countdown (Cancel) and active (Open only) categories", async () => {
    await registerProtectCategory();
    const calls = m(Notifications.setNotificationCategoryAsync).mock.calls;
    type Act = { identifier: string; buttonTitle: string };
    const byId: Record<string, Act[]> = Object.fromEntries(calls.map((c) => [c[0], c[1] as Act[]]));
    expect(byId[CATEGORY_PROTECT].map((a) => a.identifier)).toEqual([ACTION_SOS, "action_open"]);
    expect(byId[CATEGORY_PROTECT][0].buttonTitle).toBe("SOS");
    expect(byId[CATEGORY_COUNTDOWN].map((a) => a.identifier)).toEqual([ACTION_CANCEL]);
    // No Cancel / SOS on an active SOS.
    expect(byId[CATEGORY_SOS_ACTIVE].map((a) => a.identifier)).toEqual(["action_open"]);
  });

  it("'ready' is posted on the protect channel with the copy", async () => {
    await showProtectNotification();
    expect(lastPost()).toMatchObject({
      identifier: PROTECT_NOTIFICATION_ID,
      trigger: { channelId: "protect" },
      content: expect.objectContaining({
        title: "SafeTrack is ready",
        body: "Tap SOS to alert your guardians. You'll have 5 seconds to cancel.",
        categoryIdentifier: CATEGORY_PROTECT,
        sticky: true,
      }),
    });
    expect(JSON.stringify(lastPost())).not.toMatch(/protect(ed|ion active)/i);
  });

  it("countdown is on the sos channel, with Cancel, and never says sent/active", async () => {
    await showSosCountdownNotification();
    const req = lastPost();
    expect(req).toMatchObject({
      identifier: PROTECT_NOTIFICATION_ID,
      trigger: { channelId: "sos" },
      content: expect.objectContaining({ categoryIdentifier: CATEGORY_COUNTDOWN, sticky: true, title: "Sending SOS…" }),
    });
    expect(`${req.content.title} ${req.content.body}`).not.toMatch(/active|sent|alerted/i);
  });

  it("dismisses protect notification", async () => {
    await dismissProtectNotification();
    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(PROTECT_NOTIFICATION_ID);
  });
});

describe("ongoing notification", () => {
  const base = { incident: null, share: null, signedIn: true, onboardingDone: true, now: Date.now() };
  it("ongoingVariant follows phase, share, session and onboarding", () => {
    expect(ongoingVariant(base)).toBe("ready");
    expect(ongoingVariant({ ...base, onboardingDone: false })).toBe("none");
    expect(ongoingVariant({ ...base, signedIn: false })).toBe("none");
    const share = { id: "s", url: "u", expiresAt: new Date(Date.now() + 60_000).toISOString() };
    expect(ongoingVariant({ ...base, share })).toBe("sharing");
    expect(ongoingVariant({ ...base, share: { ...share, expiresAt: new Date(0).toISOString() } })).toBe("ready");
    expect(ongoingVariant({ ...base, incident: inc({ phase: "QUEUED" }) })).toBe("sosSending");
    expect(ongoingVariant({ ...base, incident: inc({ phase: "PENDING", serverAcked: true }) })).toBe("sosSending");
    expect(ongoingVariant({ ...base, incident: inc({ phase: "ACTIVE", status: "ACTIVE", serverAcked: true }) })).toBe("sosActive");
    expect(ongoingVariant({ ...base, incident: inc({ phase: "CANCEL_QUEUED" }) })).toBe("sosCancelling");
    expect(ongoingVariant({ ...base, incident: inc({ phase: "RESOLVED" }) })).toBe("ready");
    // An open SOS wins even while signed out (a 401 during an SOS defers the sign-out).
    expect(ongoingVariant({ ...base, signedIn: false, incident: inc({ phase: "ACTIVE" }) })).toBe("sosActive");
  });

  it("during the countdown the posted notification is 'Sending SOS…', then 'SOS active' after activation", async () => {
    useIncident.setState({ current: inc({ phase: "PENDING", serverAcked: true }) });
    await syncOngoingNotification();
    expect(lastPost().content.title).toBe("Sending SOS…");
    useIncident.setState({ current: inc({ phase: "ACTIVE", status: "ACTIVE", serverAcked: true }) });
    await syncOngoingNotification();
    expect(lastPost()).toMatchObject({
      trigger: { channelId: "sos" },
      content: expect.objectContaining({ title: "SOS active · sharing your location", categoryIdentifier: CATEGORY_SOS_ACTIVE }),
    });
  });

  it("does not re-post an unchanged variant (no repeated buzz), unless forced", async () => {
    await syncOngoingNotification();
    await syncOngoingNotification();
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    await syncOngoingNotification({ force: true });
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  });

  it("signed out → the SOS shortcut is dismissed", async () => {
    useSession.setState({ status: "signedOut" });
    await syncOngoingNotification();
    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(PROTECT_NOTIFICATION_ID);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it("'ready' waits for onboarding", async () => {
    mockOnboarding.done = false;
    await syncOngoingNotification();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});

describe("handleNotificationTask (lock-screen action handler)", () => {
  it("triggers SOS when ACTION_SOS is received", async () => {
    await handleNotificationTask({ actionIdentifier: ACTION_SOS }, null);
    expect(triggerSos).toHaveBeenCalledWith({ trigger: "NOTIFICATION_ACTION" });
  });

  it("SOS action while an SOS is open does nothing (no second trigger)", async () => {
    useIncident.setState({ current: inc({ phase: "ACTIVE", status: "ACTIVE", serverAcked: true }) });
    await handleNotificationTask({ actionIdentifier: ACTION_SOS }, null);
    expect(triggerSos).not.toHaveBeenCalled();
  });

  it("cancels inside the cancel window (QUEUED, or PENDING before graceUntil)", async () => {
    useIncident.setState({ current: inc({ phase: "QUEUED" }) });
    await handleNotificationTask({ actionIdentifier: ACTION_CANCEL }, null);
    expect(cancelSos).toHaveBeenCalledTimes(1);
    useIncident.setState({ current: inc({ phase: "PENDING", serverAcked: true, localGraceUntil: Date.now() + 3000 }) });
    await handleNotificationTask({ actionIdentifier: ACTION_CANCEL }, null);
    expect(cancelSos).toHaveBeenCalledTimes(2);
  });

  it("Cancel can never end an ACTIVE SOS (two-step confirm in the app only)", async () => {
    for (const phase of ["ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"] as const) {
      useIncident.setState({ current: inc({ phase, status: phase, serverAcked: true }) });
      await handleNotificationTask({ actionIdentifier: ACTION_CANCEL }, null);
    }
    useIncident.setState({ current: inc({ phase: "PENDING", serverAcked: true, localGraceUntil: Date.now() - 1 }) });
    await handleNotificationTask({ actionIdentifier: ACTION_CANCEL }, null);
    expect(cancelSos).not.toHaveBeenCalled();
    expect(canCancelFromNotification(null)).toBe(false);
  });

  it("ignores unknown actions or task errors safely", async () => {
    await handleNotificationTask(null, new Error("bg task err") as any);
    await handleNotificationTask({ actionIdentifier: "other" }, null);
    expect(triggerSos).not.toHaveBeenCalled();
    expect(cancelSos).not.toHaveBeenCalled();
  });
});

