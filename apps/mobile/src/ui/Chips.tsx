import { useEffect, useRef } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { t } from "../i18n";
import {
  motion,
  radius,
  size,
  space,
  statusTone,
  toneAlias,
  useReducedMotion,
  useTheme,
  type IncidentStatusName,
  type Tone,
} from "../theme";
import type { IconName } from "./Icon";
import { Text } from "./Text";

// ───────────────────────────────── StatusLabel ─────────────────────────────────

export type StatusLabelProps = {
  label: string;
  /** Tone of the dot. Or pass `status` to use the shared incident status → tone map. */
  tone?: Tone;
  status?: IncidentStatusName;
  /** Pill fill (solid tone, white label). Only for ACTIVE / SOS. */
  filled?: boolean;
  /** "md" (micro label) or "lg" (footnote label, detail headers). */
  size?: "md" | "lg";
};

/** Status = 8 dp dot + label, no border, never colour alone. Parents set alignment. */
export function StatusLabel({ label, tone, status, filled, size: sz = "md" }: StatusLabelProps) {
  const th = useTheme();
  const name = status ? statusTone[status] : toneAlias[tone ?? "neutral"];
  const tk = th.tone(name);
  // Beacon ACTIVE gets a `sos.soft` pill; everything else is dot + label, no box.
  const fill = filled ?? false;
  return (
    <View accessible accessibilityLabel={label} style={[s.label, fill && [s.filled, { backgroundColor: tk.bg }]]}>
      <View style={[s.dot, { backgroundColor: tk.solid }]} />
      <Text variant={sz === "lg" ? "footnoteStrong" : "micro"} color={fill ? tk.fg : th.c.text.primary} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

// ───────────────────────────────── Legacy chip API ─────────────────────────────────

export type StatusChipProps = {
  tone: Tone;
  label: string;
  /** Ignored: status is shown as dot + label (kept for API compatibility). */
  icon?: IconName;
  size?: "md" | "lg";
  /** Pill fill. Only for ACTIVE / SOS. */
  solid?: boolean;
};

/** @deprecated use StatusLabel. Renders a StatusLabel (no border, no tinted box). */
export function StatusChip({ tone, label, size: sz, solid }: StatusChipProps) {
  return <StatusLabel tone={tone} label={label} size={sz} filled={solid} />;
}

/** Guardian Telegram link state: Linked (green dot) / Waiting for Telegram (amber dot). */
export function LinkStatusChip({ linked, size: sz }: { linked: boolean; size?: "md" | "lg" }) {
  return linked ? (
    <StatusLabel tone="success" label={t("guardians.status.linked")} size={sz} />
  ) : (
    <StatusLabel tone="warning" label={t("guardians.status.waiting")} size={sz} />
  );
}

/** Small count badge (radius xs). */
export function Badge({ label, tone = "neutral" }: { label: string | number; tone?: Tone }) {
  const th = useTheme();
  const neutral = toneAlias[tone] === "neutral";
  const bg = neutral ? th.c.action.primary : th.tone(tone).solid;
  const fg = neutral ? th.c.text.inverse : th.tone(tone).onSolid;
  return (
    <View style={[s.badge, { backgroundColor: bg }]}>
      <Text variant="micro" color={fg} tabular>
        {String(label)}
      </Text>
    </View>
  );
}

/**
 * 8 dp status dot. `pulse` draws the SOS halo (scale 1 → 1.08·, opacity 0.35 → 0, 2.4 s) — the one perpetual
 * animation in the product — so it only animates for the `sos` tone, and never under reduced motion.
 */
export function StatusDot({ tone, pulse = false, accessibilityLabel }: { tone: Tone; pulse?: boolean; accessibilityLabel?: string }) {
  const th = useTheme();
  const reduced = useReducedMotion();
  const animate = pulse && !reduced && toneAlias[tone] === "sos";
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!animate) {
      a.setValue(0);
      return;
    }
    const loop = Animated.loop(Animated.timing(a, { toValue: 1, duration: motion.beaconPulse.durationMs, easing: motion.easing.standard, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [animate, a]);
  const color = th.tone(tone).solid;
  return (
    <View accessible={!!accessibilityLabel} accessibilityLabel={accessibilityLabel} style={s.dotWrap}>
      {animate ? (
        <Animated.View
          style={[
            s.dotHalo,
            {
              backgroundColor: color,
              opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
              transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [1, 2] }) }],
            },
          ]}
        />
      ) : null}
      <View style={[s.dot, { backgroundColor: color }]} />
    </View>
  );
}

/** Initials avatar: periwinkle-soft disc with Bricolage initials (status is said by a StatusLabel, not the avatar). */
export function Avatar({ initials, size: d = size.avatar, tone }: { initials: string; size?: number; tone?: Tone }) {
  const th = useTheme();
  const tk = th.tone(tone ?? "accent");
  const variant = d >= size.avatarLg ? "title2" : d >= size.avatar ? "headline" : "micro";
  return (
    <View
      style={[s.avatar, { width: d, height: d, backgroundColor: tk.bg, borderColor: th.c.surface }]}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Text variant={variant} color={tk.fg} maxFontSizeMultiplier={1.2}>
        {initials}
      </Text>
    </View>
  );
}

/** Hairline divider (decorative). */
export function Divider({ inset = 0 }: { inset?: number }) {
  const th = useTheme();
  return <View style={[s.divider, { marginLeft: inset, backgroundColor: th.c.border }]} />;
}

const s = StyleSheet.create({
  label: { flexDirection: "row", alignItems: "center", gap: space.xs, flexShrink: 1 },
  filled: { paddingHorizontal: space.sm, paddingVertical: space.xxs, borderRadius: radius.pill },
  badge: { minWidth: space.ml, height: space.ml, paddingHorizontal: space.xxs, borderRadius: radius.xs, alignItems: "center", justifyContent: "center" },
  dotWrap: { width: size.dot * 2, height: size.dot * 2, alignItems: "center", justifyContent: "center" },
  dot: { width: size.dot, height: size.dot, borderRadius: radius.pill },
  dotHalo: { position: "absolute", width: size.dot, height: size.dot, borderRadius: radius.pill },
  avatar: { borderRadius: radius.pill, alignItems: "center", justifyContent: "center", borderWidth: size.hairline },
  divider: { height: size.hairline },
});
