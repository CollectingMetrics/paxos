import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { t } from "../i18n";
import { size, space, useTheme, type Tone } from "../theme";
import { StatusDot } from "./Chips";
import type { IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { Text } from "./Text";

export type IconAction = {
  icon: IconName;
  /** Spoken name (and visible label if `showLabel`). */
  label: string;
  onPress: () => void;
  showLabel?: boolean;
  disabled?: boolean;
};

export type AppBarProps = {
  title: string;
  /** Shows a back (or close) button on the left. */
  onBack?: () => void;
  /** "back" = arrow (stack), "close" = × (modals). */
  backIcon?: "back" | "close";
  right?: IconAction[];
  /** Compact safety-status dot next to the title (always pass the status text as label). */
  statusDot?: { tone: Tone; label: string };
  /**
 * "large" (default): navigation row, then the title in Bricolage `title1` on its own line at the 20 dp gutter.
 * "compact": `headline` title inside the 56 dp row (modals, screens whose hero already names the subject).
 */
  variant?: "large" | "compact";
  /** @deprecated home style; Home now draws its own header. Treated as a gutter-aligned compact title. */
  large?: boolean;
  /** Custom node rendered under the title (e.g. stepper progress). */
  children?: ReactNode;
};

/** Top app bar. Titles are announced as headers. */
export function AppBar({ title, onBack, backIcon = "back", right, statusDot, variant = "large", large, children }: AppBarProps) {
  const th = useTheme();
  const compact = variant === "compact" || large;
  const dot = statusDot ? <StatusDot tone={statusDot.tone} accessibilityLabel={t("a11y.statusDot", { text: statusDot.label })} /> : null;
  return (
    <View style={{ backgroundColor: th.c.bg }}>
      <View style={s.row}>
        {onBack ? (
          <IconButton
            icon={backIcon === "close" ? "close" : "arrow-left"}
            accessibilityLabel={backIcon === "close" ? t("a11y.closeScreen") : t("a11y.goBack")}
            onPress={onBack}
          />
        ) : (
          <View style={large ? s.gutterSpacer : s.edgeSpacer} />
        )}
        <View style={s.titleWrap}>
          {compact ? (
            <>
              <Text variant="headline" numberOfLines={1} accessibilityRole="header" style={s.title}>
                {title}
              </Text>
              {dot}
            </>
          ) : null}
        </View>
        <View style={s.actions}>
          {right?.map((a) => (
            <IconButton
              key={a.label}
              icon={a.icon}
              accessibilityLabel={a.label}
              label={a.showLabel ? a.label : undefined}
              onPress={a.onPress}
              disabled={a.disabled}
            />
          ))}
        </View>
      </View>
      {compact ? null : (
        <View style={s.largeTitle}>
          <Text variant="title1" numberOfLines={2} accessibilityRole="header" style={s.title}>
            {title}
          </Text>
          {dot}
        </View>
      )}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  row: { minHeight: size.appBar, flexDirection: "row", alignItems: "center", paddingHorizontal: space.xxs },
  edgeSpacer: { width: space.sm },
  gutterSpacer: { width: space.md },
  titleWrap: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.xxs },
  title: { flexShrink: 1 },
  largeTitle: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.gutter, paddingBottom: space.xs },
  actions: { flexDirection: "row", alignItems: "center" },
});
