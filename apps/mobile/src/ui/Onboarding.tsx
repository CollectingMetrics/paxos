import type { ReactNode } from "react";
import { View } from "react-native";
import { t, type StringKey } from "../i18n";
import { makeStyles, radius, size, space, useTheme } from "../theme";
import { Banner } from "./Banner";
import { Button, OutlineButton, PrimaryButton, TextButton } from "./Button";
import { Card } from "./Card";
import { StatusLabel } from "./Chips";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { Screen } from "./Screen";
import { RichText, Text } from "./Text";

// ───────────────────────────────── StepperHeader ─────────────────────────────────

export type StepperHeaderProps = {
  step: number;
  total?: number;
  onBack?: () => void;
  /** Top-right "Skip" text button, when allowed. */
  onSkip?: () => void;
  skipLabel?: string;
};

/** Back · segmented progress (one segment per step) · "Step n of N" · optional Skip. */
export function StepperHeader({ step, total = 5, onBack, onSkip, skipLabel }: StepperHeaderProps) {
  const th = useTheme();
  const st = useStyles();
  const label = t("onboarding.stepOf", { step, total });
  return (
    <View style={[st.header, { backgroundColor: th.c.bg }]}>
      <View style={st.headerRow}>
        {onBack ? (
          <IconButton icon="arrow-left" accessibilityLabel={t("a11y.goBack")} onPress={onBack} />
        ) : (
          <View style={st.headerSpacer} />
        )}
        <View
          style={st.segments}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t("a11y.stepProgress", { step, total })}
          accessibilityValue={{ min: 0, max: total, now: step }}
        >
          {Array.from({ length: total }).map((_, i) => (
            <View key={i} style={[st.segment, { backgroundColor: i < step ? th.c.accent : th.c.border }]} />
          ))}
        </View>
        {onSkip ? (
          <TextButton label={skipLabel ?? t("onboarding.skip")} onPress={onSkip} />
        ) : (
          <Text variant="footnote" tone="tertiary" tabular style={st.stepText} importantForAccessibility="no">
            {label}
          </Text>
        )}
      </View>
    </View>
  );
}

// ───────────────────────────────── PermissionStepScreen ─────────────────────────────────

export type StepAction = { label: string; onPress: () => void; loading?: boolean; disabled?: boolean };

export type PermissionStepScreenProps = {
  step: number;
  total?: number;
  icon: IconName;
  title: string;
  /** Plain-language why (supports **bold**). */
  body: string;
  /** "What you'll see" box: exact system choice to tap (supports **bold**, highlighted in the accent). */
  hint?: string;
  /** Status: "granted" shows a teal Done label. */
  status?: "granted" | "pending";
  primary: StepAction;
  secondary?: StepAction;
  onSkip?: () => void;
  skipLabel?: string;
  onBack?: () => void;
  /** Inline amber warning (e.g. precise off, continue-without consequence). */
  warning?: string;
  /** Extra content (StepList for battery, embedded Add-guardian form). */
  children?: ReactNode;
};

/**
 * Onboarding template: segmented stepper · tinted symbol tile · Bricolage `title1` · why ·
 * "What you'll see" mock of the system dialog · periwinkle primary + text secondary in the thumb zone.
 */
export function PermissionStepScreen({
  step,
  total = 5,
  icon,
  title,
  body,
  hint,
  status,
  primary,
  secondary,
  onSkip,
  skipLabel,
  onBack,
  warning,
  children,
}: PermissionStepScreenProps) {
  const th = useTheme();
  const st = useStyles();
  const granted = status === "granted";
  return (
    <Screen
      keyboard
      header={<StepperHeader step={step} total={total} onBack={onBack} onSkip={onSkip} skipLabel={skipLabel} />}
      footer={
        <>
          <PrimaryButton {...primary} fullWidth />
          {secondary ? <Button variant="text" {...secondary} fullWidth /> : null}
        </>
      }
    >
      <View style={st.hero}>
        <View style={[st.tile, { backgroundColor: granted ? th.c.success.soft : th.c.accentSoft }]}>
          <Icon name={granted ? "check" : icon} size={size.iconLg} color={granted ? th.c.success.base : th.c.accent} />
        </View>
        {granted ? <StatusLabel tone="success" label={t("onboarding.done")} /> : null}
      </View>
      <View style={st.copy}>
        <Text variant="title1" accessibilityRole="header">
          {title}
        </Text>
        <RichText variant="body" tone="secondary">
          {body}
        </RichText>
      </View>
      {hint ? (
        <View style={st.hintBox}>
          <Text variant="footnoteStrong" tone="secondary">
            {t("onboarding.whatYoullSee")}
          </Text>
          <View style={st.mock}>
            <Icon name="gesture-tap" size={size.iconSm} color={th.c.accent} />
            <RichText variant="body" boldColor={th.c.accent} style={st.flex}>
              {hint}
            </RichText>
          </View>
        </View>
      ) : null}
      {warning ? <Banner tone="warning" message={warning} /> : null}
      {children}
    </Screen>
  );
}

// ───────────────────────────────── PermissionCard ─────────────────────────────────

export type PermissionKind = "location" | "background" | "notifications" | "battery" | "gps" | "precise";

const KIND_ICON: Record<PermissionKind, IconName> = {
  location: "map-marker-off",
  background: "map-marker-radius",
  notifications: "bell-off-outline",
  battery: "battery-alert",
  gps: "crosshairs-gps",
  precise: "crosshairs-question",
};

/** Inline "this permission is missing" panel: amber soft fill, no border, neutral outline Fix button. */
export function PermissionCard({ kind, onFix, loading }: { kind: PermissionKind; onFix: () => void; loading?: boolean }) {
  const th = useTheme();
  const st = useStyles();
  const base = `permissionCard.${kind}` as const;
  return (
    <Card tone="warning">
      <View style={st.pcRow}>
        <Icon name={KIND_ICON[kind]} color={th.c.warning.base} />
        <View style={st.flex}>
          <Text variant="headline">{t(`${base}.title` as StringKey)}</Text>
          <RichText variant="subhead" tone="secondary">
            {t(`${base}.body` as StringKey)}
          </RichText>
        </View>
      </View>
      <OutlineButton label={t(`${base}.action` as StringKey)} onPress={onFix} loading={loading} fullWidth />
    </Card>
  );
}

const useStyles = makeStyles((th) => ({
  flex: { flex: 1 },
  header: { paddingHorizontal: space.xxs, paddingBottom: space.xs },
  headerRow: { flexDirection: "row", alignItems: "center", minHeight: size.appBar, gap: space.xs },
  headerSpacer: { width: space.md },
  segments: { flex: 1, flexDirection: "row", gap: space.xxs + 2 },
  segment: { flex: 1, height: size.progressBar, borderRadius: radius.pill },
  stepText: { paddingHorizontal: space.sm, minWidth: space.xxxl, textAlign: "right" },
  hero: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingTop: space.lg },
  tile: { width: space.xxxl, height: space.xxxl, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  copy: { gap: space.sm },
  hintBox: {
    backgroundColor: th.c.surfaceRaised,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
    marginTop: space.xs,
  },
  // A miniature of the Android permission dialog: the exact option to tap, on the dialog's own surface.
  mock: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    backgroundColor: th.c.surface,
    borderRadius: radius.control,
    padding: space.md,
  },
  pcRow: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
}));
