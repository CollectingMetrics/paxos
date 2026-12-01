import { StyleSheet, View } from "react-native";
import { t, tn } from "../i18n";
import { radius, size, space, toneAlias, useTheme, type Tone, type ToneName } from "../theme";
import { TextButton } from "./Button";
import { Icon, type IconName } from "./Icon";
import { RichText } from "./Text";

export type BannerAction = { label: string; onPress: () => void; loading?: boolean };

export type BannerProps = {
  /** Supports `**bold**` spans. */
  message: string;
  tone?: Exclude<Tone, "primary">;
  icon?: IconName;
  action?: BannerAction;
  /** Second action, e.g. "Add number" next to "Save anyway". */
  secondaryAction?: BannerAction;
};

const defaultIcon: Record<ToneName, IconName> = {
  sos: "alert-circle",
  warning: "alert",
  accent: "information",
  success: "check-circle",
  neutral: "information",
};

/** Soft fill, radius 16, icon + text + trailing text action, no border. Announced politely. */
export function Banner({ message, tone = "info", icon, action, secondaryAction }: BannerProps) {
  const th = useTheme();
  const name = toneAlias[tone];
  const tk = th.tone(name);
  return (
    <View
      style={[s.wrap, { backgroundColor: tk.bg }]}
      accessibilityRole={name === "sos" ? "alert" : "summary"}
      accessibilityLiveRegion="polite"
    >
      <View style={s.row}>
        <Icon name={icon ?? defaultIcon[name]} size={size.iconSm} color={tk.fg} />
        <RichText variant="subhead" style={s.msg}>
          {message}
        </RichText>
      </View>
      {action || secondaryAction ? (
        <View style={s.actions}>
          {secondaryAction ? <TextButton {...secondaryAction} /> : null}
          {action ? <TextButton {...action} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Error banner (red soft fill) for request errors. Always give an action. */
export function ErrorBanner({ message, action }: { message: string; action?: BannerAction }) {
  return <Banner tone="danger" message={message} action={action} />;
}

/** Amber "You're offline" banner. `message` overrides the default copy (e.g. share screen). */
export function OfflineBanner({ pending, message, action }: { pending?: number; message?: string; action?: BannerAction }) {
  const text = message ?? (pending && pending > 0 ? tn("banners.offlinePending", pending) : t("banners.offline"));
  return <Banner tone="warning" icon="wifi-off" message={text} action={action} />;
}

const s = StyleSheet.create({
  wrap: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.xxs },
  row: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: space.hairline },
  msg: { flex: 1 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.xxs, marginRight: -space.sm, marginBottom: -space.xs },
});
