import { ActivityIndicator, StyleSheet, View } from "react-native";
import { t } from "../i18n";
import { radius, size, space, toneAlias, useTheme, type Tone } from "../theme";
import { Beacon } from "./Beacon";
import { PrimaryButton, TonalButton } from "./Button";
import { Icon, type IconName } from "./Icon";
import { RichText, Text } from "./Text";

/**
 * Illustration slot: a bare outline symbol (no tinted disc). Neutral / accent tones render in `text.secondary`
 * so colour only appears when it means something. `diameter` sets the glyph size (default 64).
 */
export function IconCircle({ icon, tone = "neutral", diameter = size.iconIllustration }: { icon: IconName; tone?: Tone; diameter?: number }) {
  const th = useTheme();
  const name = toneAlias[tone];
  const color = name === "neutral" || name === "accent" ? th.c.text.secondary : th.tone(name).fg;
  return (
    <View style={[s.slot, { width: diameter, height: diameter }]}>
      <Icon name={icon} size={Math.min(diameter, size.iconIllustration)} color={color} />
    </View>
  );
}

export type EmptyStateProps = {
  icon: IconName;
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void; disabled?: boolean };
};

/** Teaches the next step: static periwinkle Beacon around the symbol, `title2`, body, primary button. */
export function EmptyState({ icon, title, body, action }: EmptyStateProps) {
  const th = useTheme();
  return (
    <View style={s.center}>
      <Beacon core={size.avatarLg} tone="accent" rings={2} box={size.avatarLg * 1.8} style={s.motif}>
        <View style={[s.disc, { backgroundColor: th.c.accentSoft }]}>
          <Icon name={icon} size={size.iconLg} color={th.c.accent} />
        </View>
      </Beacon>
      <View style={s.copy}>
        <Text variant="title2" align="center" accessibilityRole="header">
          {title}
        </Text>
        {body ? (
          <RichText variant="body" tone="secondary" align="center">
            {body}
          </RichText>
        ) : null}
      </View>
      {action ? <PrimaryButton label={action.label} onPress={action.onPress} disabled={action.disabled} /> : null}
    </View>
  );
}

/** Full-area error with a retry (lists / detail with no cache). */
export function ErrorState({ message, onRetry, retryLabel, loading }: { message: string; onRetry: () => void; retryLabel?: string; loading?: boolean }) {
  return (
    <View style={s.center} accessibilityRole="alert">
      <IconCircle icon="cloud-alert" tone="warning" diameter={size.iconHero} />
      <Text variant="headline" align="center">
        {message}
      </Text>
      <TonalButton label={retryLabel ?? t("common.tryAgain")} onPress={onRetry} loading={loading} icon="refresh" />
    </View>
  );
}

/** Centred whole-area wait. Prefer Skeleton for lists and cards. */
export function LoadingState({ label }: { label?: string }) {
  const th = useTheme();
  return (
    <View style={s.center} accessible accessibilityLabel={label ?? t("a11y.loading")} accessibilityState={{ busy: true }}>
      <ActivityIndicator color={th.c.text.secondary} />
      {label ? (
        <Text variant="subhead" tone="secondary" align="center">
          {label}
        </Text>
      ) : null}
    </View>
  );
}

/** Numbered steps; each step supports `**bold**` spans (battery onboarding, Health sheet). */
export function StepList({ steps }: { steps: readonly string[] }) {
  const th = useTheme();
  return (
    <View style={s.steps}>
      {steps.map((step, i) => (
        <View key={i} style={s.step} accessible accessibilityLabel={`${i + 1}. ${step.replace(/\*\*/g, "")}`}>
          <View style={[s.num, { backgroundColor: th.c.surfaceRaised }]}>
            <Text variant="micro" tabular maxFontSizeMultiplier={1.3}>
              {String(i + 1)}
            </Text>
          </View>
          <RichText variant="body" style={s.stepText}>
            {step}
          </RichText>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  slot: { alignItems: "center", justifyContent: "center" },
  motif: { marginBottom: space.xs },
  disc: { width: size.avatarLg, height: size.avatarLg, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  center: { alignItems: "center", justifyContent: "center", gap: space.md, paddingVertical: space.xl, paddingHorizontal: space.lg },
  copy: { alignItems: "center", gap: space.xs },
  steps: { gap: space.sm },
  step: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  num: { width: size.icon, height: size.icon, marginTop: space.hairline, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  stepText: { flex: 1 },
});
