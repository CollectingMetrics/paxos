// Notification channels + foreground presentation handler.
// Channel settings are immutable after creation on Android (only name/description can change), so the
// values below are final once a user installs the app: changing importance later needs a new channel id.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { strings } from "../i18n/strings.en";
import { log } from "../lib/log";

export type ChannelId = "protect" | "sos" | "alerts";

export const CHANNELS: Record<ChannelId, Notifications.NotificationChannelInput> = {
  protect: {
    name: strings.notifications.channels.protect,
    description: strings.notifications.channelDescriptions.protect,
    // DEFAULT, not LOW: Android 12+ hides silent notifications from the lock screen (⚠️ verify on HyperOS).
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: null,
    enableVibrate: false,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    showBadge: false,
  },
  sos: {
    name: strings.notifications.channels.sos,
    description: strings.notifications.channelDescriptions.sos,
    importance: Notifications.AndroidImportance.MAX,
    enableVibrate: true,
    vibrationPattern: [0, 400, 200, 400],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    // Only takes effect if the user grants Do Not Disturb access.
    bypassDnd: true,
  },
  alerts: {
    name: strings.notifications.channels.alerts,
    description: strings.notifications.channelDescriptions.alerts,
    importance: Notifications.AndroidImportance.HIGH,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  },
};

let ensured: Promise<void> | null = null;

/** Creates the three channels. Idempotent: safe to call at bootstrap, before the permission prompt and before notifying. */
export function ensureChannels(): Promise<void> {
  if (Platform.OS !== "android") return Promise.resolve();
  if (!ensured) {
    ensured = (async () => {
      for (const id of Object.keys(CHANNELS) as ChannelId[]) {
        await Notifications.setNotificationChannelAsync(id, CHANNELS[id]);
      }
    })().catch((e) => {
      ensured = null; // allow a retry on the next call
      log.warn("ensureChannels failed", e);
    });
  }
  return ensured;
}

/** Reads the channel a presented notification belongs to (trigger.channelId on Android, else our data.channel tag). */
export function channelOf(n: Notifications.Notification): string | null {
  const trigger = n.request.trigger as { channelId?: string | null } | null;
  if (trigger && typeof trigger.channelId === "string") return trigger.channelId;
  const tagged = n.request.content.data?.channel;
  return typeof tagged === "string" ? tagged : null;
}

let handlerInstalled = false;

/**
 * Foreground presentation: banner + sound for sos/alerts, list only (no banner, silent) for protect and
 * for the ongoing SOS status notification (`data.ongoing`): the SOS screen is already showing that state.
 */
export function installNotificationHandler(): void {
  if (handlerInstalled) return;
  handlerInstalled = true;
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const quiet = channelOf(n) === "protect" || n.request.content.data?.ongoing === true;
      return {
        shouldShowBanner: !quiet,
        shouldShowList: true,
        shouldPlaySound: !quiet,
        shouldSetBadge: false,
      };
    },
  });
}

/** Test hook. */
export function __resetChannelsForTests(): void {
  ensured = null;
  handlerInstalled = false;
}
