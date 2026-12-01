import { Pressable, StyleSheet, View } from "react-native";
import { t } from "../i18n";
import { radius, size, space, toneAlias, useTheme, type Tone } from "../theme";
import { StatusDot } from "./Chips";
import { Icon, type IconName } from "./Icon";
import { Skeleton } from "./Skeleton";
import { Text } from "./Text";

/**, highest priority first. */
export type SafetyStatusKey =
  | "SOS_PENDING"
  | "SOS_ACTIVE"
  | "SOS_UNDELIVERED"
  | "PROBLEM_CRITICAL"
  | "OFFLINE"
  | "PROBLEM_MINOR"
  | "SHARING"
  | "READY";

export type SafetyStatus = {
  key: SafetyStatusKey;
  /** Exact status text, built by the status selector with t("status.…"). */
  text: string;
  /** Extra minor problems → "+{k} more". */
  more?: number;
};

/** Priority, tone and icon per status key. Sharing live is haven teal (Beacon). */
export const SAFETY_STATUS_META: Record<SafetyStatusKey, { priority: number; tone: Tone; icon: IconName }> = {
  SOS_PENDING: { priority: 1, tone: "sos", icon: "alarm-light" },
  SOS_ACTIVE: { priority: 2, tone: "sos", icon: "alarm-light" },
  SOS_UNDELIVERED: { priority: 3, tone: "sos", icon: "wifi-off" },
  PROBLEM_CRITICAL: { priority: 4, tone: "warning", icon: "alert" },
  OFFLINE: { priority: 5, tone: "warning", icon: "wifi-off" },
  PROBLEM_MINOR: { priority: 6, tone: "warning", icon: "alert-circle" },
  SHARING: { priority: 7, tone: "success", icon: "map-marker-radius" },
  READY: { priority: 8, tone: "success", icon: "shield-check" },
};

export type SafetyStatusBarProps = {
  status: SafetyStatus;
  onPress: () => void;
  /** First paint: skeleton (≤ 300 ms). */
  loading?: boolean;
};

/**
 * The status sentence (Home, Beacon brief): a soft tone pill with the status dot, the exact text and a chevron.
 * Problems are amber, ready / sharing teal, SOS keys a solid signal-red pill with white text. Never colour alone.
 */
export function SafetyStatusBar({ status, onPress, loading }: SafetyStatusBarProps) {
  const th = useTheme();
  if (loading) return <Skeleton variant="line" width="60%" />;
  const meta = SAFETY_STATUS_META[status.key];
  const name = toneAlias[meta.tone];
  const isSos = name === "sos";
  const tk = th.tone(meta.tone);
  const text = status.more && status.more > 0 ? `${status.text} ${t("common.plusMore", { k: status.more })}` : status.text;
  const fg = isSos ? th.c.onFill : th.c.text.primary;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t("a11y.statusBar", { text })}
      hitSlop={space.xxs}
      style={({ pressed }) => [
        s.pill,
        { backgroundColor: isSos ? (pressed ? th.c.sos.pressed : th.c.sos.fill) : pressed ? th.c.pressed : tk.bg },
      ]}
    >
      {isSos ? <Icon name={meta.icon} size={size.iconXs} color={th.c.onFill} filled /> : <StatusDot tone={meta.tone} />}
      <View style={s.textWrap}>
        <Text variant="footnoteStrong" color={fg} numberOfLines={2}>
          {text}
        </Text>
      </View>
      <Icon name="chevron-right" size={size.iconXs} color={isSos ? th.c.onFill : th.c.text.secondary} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  pill: {
    alignSelf: "flex-start",
    minHeight: space.xl2,
    borderRadius: radius.pill,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingLeft: space.sm,
    paddingRight: space.sm,
    paddingVertical: space.xs,
    maxWidth: "100%",
  },
  textWrap: { flexShrink: 1 },
});
