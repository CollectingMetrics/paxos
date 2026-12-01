import type { ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { makeStyles, radius, size, space, useTheme, type Tone } from "../theme";
import { StatusDot } from "./Chips";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

export type CardProps = {
  title?: string;
  children?: ReactNode;
  /** Makes the whole card a button. Then pass `accessibilityLabel`. */
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Status card: soft tone fill, no border. Default neutral surface. */
  tone?: Tone;
  /** Right side of the title row (status label, icon button). */
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

const useStyles = makeStyles((t) => ({
  flex: { flex: 1 },
  card: {
    backgroundColor: t.c.surface,
    borderRadius: radius.md,
    padding: space.cardPaddingLg,
    gap: space.sm,
    // Day: white surface on bg needs a hairline. Night: tone step only.
    borderWidth: t.name === "light" ? size.hairline : 0,
    borderColor: t.c.border,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  row: {
    minHeight: size.statusBarMin + space.xs,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  },
  rowText: { flex: 1, gap: space.hairline },
  lead: { width: space.xl2, height: space.xl2, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  value: { maxWidth: "45%", textAlign: "right" },
  kv: { paddingVertical: space.sm, paddingHorizontal: space.md, gap: space.hairline },
  section: { paddingHorizontal: space.md, paddingTop: space.lg, paddingBottom: space.xs },
  sectionFlush: { paddingTop: space.lg, paddingBottom: space.xs },
  group: {
    backgroundColor: t.c.surface,
    borderRadius: radius.md,
    borderWidth: t.name === "light" ? size.hairline : 0,
    borderColor: t.c.border,
    overflow: "hidden",
  },
}));

/** Panel: `surface`, radius 20, padding 20, no tinted border. */
export function Card({ title, children, onPress, accessibilityLabel, tone, right, style }: CardProps) {
  const th = useTheme();
  const s = useStyles();
  const tinted = tone && tone !== "neutral" ? { backgroundColor: th.tone(tone).bg, borderWidth: 0 } : null;
  const content = (
    <>
      {title || right ? (
        <View style={s.titleRow}>
          {title ? (
            <Text variant="headline" style={s.flex} accessibilityRole="header">
              {title}
            </Text>
          ) : (
            <View style={s.flex} />
          )}
          {right}
        </View>
      ) : null}
      {children}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? title}
        style={({ pressed }) => [s.card, tinted, pressed && { backgroundColor: th.c.pressed }, style]}
      >
        {content}
      </Pressable>
    );
  }
  return <View style={[s.card, tinted, style]}>{content}</View>;
}

/** Grouped list container: rows separated by inset hairlines on one `surface` panel (Settings, Guardians, Health). */
export function ListGroup({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const s = useStyles();
  return <View style={[s.group, style]}>{children}</View>;
}

/** Inset of row dividers inside a ListGroup with a leading 40 dp icon tile / avatar. */
export const ROW_DIVIDER_INSET = space.md + space.xl2 + space.md;

export type ListRowProps = {
  title: string;
  subtitle?: string;
  /** Right-aligned value text. */
  value?: string;
  icon?: IconName;
  iconColor?: string;
  /** Tone of the leading icon tile (soft fill + tone glyph). Default neutral. */
  iconTone?: Tone;
  /** Custom right element (status label, switch). */
  right?: ReactNode;
  /** Custom left element (avatar). Overrides `icon`. */
  left?: ReactNode;
  onPress?: () => void;
  /** Shows a chevron (default: true when pressable). */
  chevron?: boolean;
  /** Destructive rows: red label, no red fill. */
  danger?: boolean;
  statusDot?: { tone: Tone; label: string };
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

/** 64 dp list row: 40 dp tinted icon tile · title + subtitle · value / right · chevron. */
export function ListRow({
  title,
  subtitle,
  value,
  icon,
  iconColor,
  iconTone,
  right,
  left,
  onPress,
  chevron,
  danger,
  statusDot,
  disabled,
  accessibilityLabel,
  accessibilityHint,
}: ListRowProps) {
  const th = useTheme();
  const s = useStyles();
  const fg = danger ? th.c.sos.text : th.c.text.primary;
  const tile = iconTone && iconTone !== "neutral" ? th.tone(iconTone) : null;
  const body = (
    <>
      {left ??
        (icon ? (
          <View style={[s.lead, { backgroundColor: tile ? tile.bg : th.c.surfaceRaised }]}>
            <Icon name={icon} size={size.iconSm} color={iconColor ?? (danger ? th.c.sos.text : tile ? tile.fg : th.c.text.secondary)} />
          </View>
        ) : null)}
      <View style={s.rowText}>
        <Text variant="headline" color={fg}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="subhead" tone="secondary">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {statusDot ? <StatusDot tone={statusDot.tone} /> : null}
      {value ? (
        <Text variant="subhead" tone="secondary" style={s.value} numberOfLines={2}>
          {value}
        </Text>
      ) : null}
      {right}
      {(chevron ?? !!onPress) ? <Icon name="chevron-right" size={size.iconSm} color={th.c.text.tertiary} /> : null}
    </>
  );
  const label = accessibilityLabel ?? [title, subtitle, value, statusDot?.label].filter(Boolean).join(", ");
  if (!onPress) {
    return (
      <View style={[s.row, disabled && { opacity: 0.4 }]} accessible accessibilityLabel={label}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: th.c.pressed }, disabled && { opacity: 0.4 }]}
    >
      {body}
    </Pressable>
  );
}

/** Read-only label/value pair (Settings profile, Health details). */
export function KeyValueRow({ label, value, caption }: { label: string; value: string; caption?: string }) {
  const s = useStyles();
  return (
    <View style={s.kv} accessible accessibilityLabel={`${label}, ${value}${caption ? `. ${caption}` : ""}`}>
      <Text variant="footnote" tone="secondary">
        {label}
      </Text>
      <Text variant="body" tabular numberOfLines={1}>
        {value}
      </Text>
      {caption ? (
        <Text variant="footnote" tone="tertiary">
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Section heading: sentence case, 13/18 600, 24 above, 8 below. Default inset 16 lines up with the content of
 * rows inside a ListGroup; `flush` aligns with the 20 dp screen gutter for sections without a panel.
 */
export function SectionHeader({ title, flush, right }: { title: string; flush?: boolean; right?: ReactNode }) {
  const s = useStyles();
  return (
    <View style={[flush ? s.sectionFlush : s.section, sh.row]}>
      <Text variant="footnoteStrong" tone="secondary" accessibilityRole="header" style={sh.flex}>
        {title}
      </Text>
      {right}
    </View>
  );
}

const sh = StyleSheet.create({ row: { flexDirection: "row", alignItems: "center" }, flex: { flex: 1 } });

export const cardStyles = StyleSheet.create({ flush: { padding: 0, gap: 0, overflow: "hidden" } });
