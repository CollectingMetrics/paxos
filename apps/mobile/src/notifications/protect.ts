// Ongoing lock-screen notification with the SOS shortcut.
// One stable identifier (PROTECT_NOTIFICATION_ID) is replaced in place by the variant that matches the current
// state; notifications/ongoing.ts decides which variant to show. Every post names its channel explicitly
// without `trigger.channelId` Android falls back to Expo's fallback channel (HIGH, PRIVATE).
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { interpolate, strings } from "../i18n/strings.en";
import { log } from "../lib/log";
import { NOTIFICATION_TASK } from "../tasks/names";
import { ensureChannels, type ChannelId } from "./channels";

export const ACTION_SOS = "action_sos";
export const ACTION_CANCEL = "action_cancel";
export const ACTION_OPEN = "action_open";
/** Ready / sharing: "SOS" + "Open". */
export const CATEGORY_PROTECT = "protect_category";
/** Cancel window (QUEUED / PENDING): "Cancel" only. */
export const CATEGORY_COUNTDOWN = "countdown_category";
/** After activation: "Open" only. Ending an active SOS needs the in-app two-step confirm. */
export const CATEGORY_SOS_ACTIVE = "sos_active_category";
export const PROTECT_NOTIFICATION_ID = "protect-ongoing";

/** Tap routing hint for the app (no PII). */
const SOS_ROUTE = "/sos";

const P = strings.notifications.protect;

let categoriesRegistered = false;

/** Registers the interactive categories. Idempotent. */
export async function registerProtectCategory(): Promise<void> {
  if (Platform.OS !== "android" || categoriesRegistered) return;
  try {
    const open = { identifier: ACTION_OPEN, buttonTitle: P.openAction, options: { opensAppToForeground: true } };
    await Notifications.setNotificationCategoryAsync(CATEGORY_PROTECT, [
      {
        identifier: ACTION_SOS,
        buttonTitle: P.sosAction,
        options: { opensAppToForeground: false, isAuthenticationRequired: false, isDestructive: true },
      },
      open,
    ]);
    await Notifications.setNotificationCategoryAsync(CATEGORY_COUNTDOWN, [
      {
        identifier: ACTION_CANCEL,
        buttonTitle: P.cancelAction,
        options: { opensAppToForeground: false, isAuthenticationRequired: false },
      },
    ]);
    await Notifications.setNotificationCategoryAsync(CATEGORY_SOS_ACTIVE, [open]);
    categoriesRegistered = true;
    log.info("notifications: categories registered");
  } catch (err) {
    log.warn("notifications: failed to register categories", err);
  }
}

/** Registers the background notification response task with expo-notifications. */
export async function registerProtectTask(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(NOTIFICATION_TASK);
    if (!isRegistered) {
      await Notifications.registerTaskAsync(NOTIFICATION_TASK);
      log.info("notifications: registered background NOTIFICATION_TASK");
    }
  } catch (err) {
    log.warn("notifications: failed to register NOTIFICATION_TASK", err);
  }
}

interface OngoingContent {
  channel: ChannelId;
  title: string;
  body: string;
  category: string | null;
  route?: string;
}

async function postOngoing(c: OngoingContent): Promise<void> {
  if (Platform.OS !== "android") return;
  await ensureChannels();
  await registerProtectCategory();
  await Notifications.scheduleNotificationAsync({
    identifier: PROTECT_NOTIFICATION_ID,
    content: {
      title: c.title,
      body: c.body,
      ...(c.category ? { categoryIdentifier: c.category } : {}),
      sticky: true,
      autoDismiss: false,
      data: { channel: c.channel, ongoing: true, ...(c.route ? { url: c.route } : {}) },
    },
    trigger: { channelId: c.channel },
  });
}

export interface ProtectNotificationOptions {
  title?: string;
  body?: string;
}

/** "SafeTrack is ready" (or a caller-supplied variant such as sharing) on the quiet `protect` channel. */
export async function showProtectNotification(opts: ProtectNotificationOptions = {}): Promise<void> {
  try {
    await registerProtectTask();
    await postOngoing({
      channel: "protect",
      title: opts.title ?? P.readyTitle,
      body: opts.body ?? P.body,
      category: CATEGORY_PROTECT,
    });
  } catch (err) {
    log.warn("notifications: showProtectNotification failed", err);
  }
}

/** Sharing live location: same SOS shortcut, `protect` channel. `until` is a formatted local time. */
export async function showSharingNotification(until: string): Promise<void> {
  await showProtectNotification({ title: P.sharingTitle, body: interpolate(P.sharingBody, { time: until }) });
}

/** QUEUED / PENDING: "Sending SOS…" with Cancel, on the `sos` channel (lock-screen PUBLIC). Never says "sent". */
export async function showSosCountdownNotification(): Promise<void> {
  try {
    await postOngoing({
      channel: "sos",
      title: P.sosTriggeredTitle,
      body: P.sosCountdownBody,
      category: CATEGORY_COUNTDOWN,
      route: SOS_ROUTE,
    });
  } catch (err) {
    log.warn("notifications: showSosCountdownNotification failed", err);
  }
}

/** ACTIVE+ (server-acked, cancel window over): "SOS active", action "Open" only. */
export async function showSosActiveNotification(): Promise<void> {
  try {
    await postOngoing({
      channel: "sos",
      title: P.sosActiveTitle,
      body: P.sosActiveBody,
      category: CATEGORY_SOS_ACTIVE,
      route: SOS_ROUTE,
    });
  } catch (err) {
    log.warn("notifications: showSosActiveNotification failed", err);
  }
}

/** CANCEL_QUEUED: no actions; the result is posted when the server confirms. */
export async function showSosCancellingNotification(): Promise<void> {
  try {
    await postOngoing({
      channel: "sos",
      title: P.cancellingTitle,
      body: P.cancellingBody,
      category: null,
      route: SOS_ROUTE,
    });
  } catch (err) {
    log.warn("notifications: showSosCancellingNotification failed", err);
  }
}

/** Dismisses the ongoing notification. */
export async function dismissProtectNotification(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.dismissNotificationAsync(PROTECT_NOTIFICATION_ID);
  } catch (err) {
    log.warn("notifications: dismissProtectNotification failed", err);
  }
}

/** logout: clear everything SafeTrack posted (status, alerts, the ongoing shortcut). Never throws. */
export async function dismissAllSafeTrackNotifications(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.dismissAllNotificationsAsync();
  } catch (err) {
    log.warn("notifications: dismissAll failed", err);
  }
}

/** Test seam only. */
export function __resetProtectForTests(): void {
  categoriesRegistered = false;
}
