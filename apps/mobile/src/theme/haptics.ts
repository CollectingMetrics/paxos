// Haptics map. Fire-and-forget: haptics must never throw or block a safety action.
import * as Haptics from "expo-haptics";
import { Vibration } from "react-native";
import { SOS_VIBRATION } from "./tokens";

const safe = (p: () => Promise<void>) => {
  try {
    p().catch(() => undefined);
  } catch {
    // device without a vibrator, or module unavailable
  }
};

export const haptics = {
  /** SOS hold: finger down. */
  holdStart: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** SOS hold: 33 % and 66 %. */
  holdTick: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** SOS hold completed. */
  sosTriggered: () => {
    safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
    try {
      Vibration.vibrate(SOS_VIBRATION);
    } catch {
      // ignore
    }
  },
  /** Countdown: every second. */
  countdownTick: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Incident became ACTIVE. */
  sosActive: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  /** Incident status advanced (ACKNOWLEDGED, EN_ROUTE). */
  statusAdvanced: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** Cancel confirmed, guardian linked, test sent. */
  success: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** Segmented control / selection change. */
  selection: () => safe(() => Haptics.selectionAsync()),
  /** Request failed, validation error on submit. */
  error: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
} as const;
