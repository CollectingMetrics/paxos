import { StyleSheet, View } from "react-native";
import { t } from "../i18n";
import { radius, size, space, ThemeScope, themes, useTheme } from "../theme";
import { Beacon } from "./Beacon";
import { OutlineButton, SosButton } from "./Button";
import { Icon } from "./Icon";
import { Text } from "./Text";

const sosC = themes.sos.c;
const CORE = size.iconLg + space.xs;

export type SosOpenStatus = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE";

export type SosStatusHeaderProps = {
  status: SosOpenStatus;
  /** Pre-formatted "Since 22:04" (or the legacy "Since 22:04 · 3 min"). */
  since?: string;
  /** Running clock "1:12" shown in the Bricolage `timer` token. */
  elapsed?: string;
  /**
 * Truthful reach sentence built by the screen from deliveries, e.g. "Alert sent to 1 of 2 guardians on Telegram"
 * Never claims guardians were alerted unless the server confirmed a delivery.
 */
  reach?: string;
  /** Override title (e.g. "Response team alerted" when no guardian is reachable). */
  title?: string;
};

/**
 * SOS Phase B header on the SOS surface: a small Beacon (pulsing only while ACTIVE / unacknowledged), the status
 * sentence in Bricolage `title1`, the truthful reach line, then "Since 22:04" and a tabular running timer.
 */
export function SosStatusHeader({ status, since, elapsed, reach, title }: SosStatusHeaderProps) {
  return (
    <ThemeScope scheme="sos">
      <View style={s.header} accessibilityLiveRegion="polite">
        <View style={s.headTop}>
          <Beacon core={CORE} tone="onSos" rings={2} pulse={status === "ACTIVE"} box={CORE + space.md}>
            <View style={s.core}>
              <Icon name="alarm-light" size={size.iconSm} color={sosC.onFill} filled />
            </View>
          </Beacon>
          {elapsed ? (
            <View style={s.clock}>
              <Text variant="timer" tabular accessibilityLabel={since}>
                {elapsed}
              </Text>
              {since ? (
                <Text variant="footnote" tone="secondary" tabular>
                  {since}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
        <Text variant="title1" accessibilityRole="header">
          {title ?? t(`sos.status.${status}.title`)}
        </Text>
        {reach ? <Text variant="bodyStrong">{reach}</Text> : null}
        <Text variant="body" tone="secondary">
          {t(`sos.status.${status}.subtitle`)}
        </Text>
        {since && !elapsed ? (
          <Text variant="footnote" tone="secondary" tabular style={s.since}>
            {since}
          </Text>
        ) : null}
      </View>
    </ThemeScope>
  );
}

/** SOS Phase B location row: teal "live" dot (amber when stale) + "last sent 10 s ago". */
export function SosLocationLine({ text, stale }: { text: string; stale?: boolean }) {
  const th = useTheme();
  return (
    <View style={s.locRow}>
      <Icon name={stale ? "crosshairs-question" : "crosshairs-gps"} size={size.iconSm} color={stale ? th.c.warning.base : th.c.success.base} />
      <Text variant="subhead" tone={stale ? "warning" : "secondary"} tabular style={s.flex}>
        {text}
      </Text>
    </View>
  );
}

/** SOS Phase B primary actions: "Call 112" (red, 56 dp) + "I'm safe" (light outline, 56 dp), 12 dp apart. */
export function SosActionBar({ onCall112, onImSafe, imSafeLoading }: { onCall112: () => void; onImSafe: () => void; imSafeLoading?: boolean }) {
  return (
    <ThemeScope scheme="sos">
      <View style={s.actions}>
        <SosButton size="lg" icon="phone" label={t("sos.actions.call112")} accessibilityLabel={t("a11y.call112")} onPress={onCall112} style={s.flex} />
        <OutlineButton
          size="lg"
          icon="shield-check"
          label={t("sos.actions.imSafe")}
          accessibilityLabel={t("a11y.imSafe")}
          onPress={onImSafe}
          loading={imSafeLoading}
          style={s.flex}
        />
      </View>
    </ThemeScope>
  );
}

export type ResolvedOutcome = "cancelled" | "safe" | "late" | "resolved";

/**
 * Resolved / cancelled hero on the normal theme ("it's over"): a static haven-teal Beacon around a check (neutral for a
 * cancelled countdown), Bricolage `title1`, and the outcome body. `body` overrides the default copy (truthful line).
 */
export function SosResolvedHero({ outcome, outcomeLabel, body }: { outcome: ResolvedOutcome; outcomeLabel?: string; body?: string }) {
  const th = useTheme();
  const neutral = outcome === "cancelled";
  const tone = neutral ? th.tone("neutral") : th.tone("success");
  return (
    <View style={s.hero} accessibilityLiveRegion="polite">
      <Beacon core={size.avatarLg + space.md} tone={neutral ? "neutral" : "success"} box={size.avatarLg * 2.4}>
        <View style={[s.heroCore, { backgroundColor: tone.bg }]}>
          <Icon name={outcome === "safe" || outcome === "late" ? "shield-check" : "check"} size={size.iconHero - space.xs} color={tone.fg} />
        </View>
      </Beacon>
      <Text variant="title1" align="center" accessibilityRole="header">
        {t(`sos.resolved.${outcome}.title`)}
      </Text>
      <Text variant="body" tone="secondary" align="center">
        {body ?? t(`sos.resolved.${outcome}.body`, { outcome: outcomeLabel ?? "" })}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: { backgroundColor: sosC.bg, paddingVertical: space.sm, gap: space.xs },
  headTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: space.sm },
  core: { width: CORE, height: CORE, borderRadius: radius.pill, backgroundColor: sosC.sos.fill, alignItems: "center", justifyContent: "center" },
  clock: { alignItems: "flex-end", gap: space.hairline },
  since: { marginTop: space.xxs },
  locRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  actions: { flexDirection: "row", gap: space.sm },
  hero: { alignItems: "center", gap: space.sm, paddingVertical: space.lg, paddingHorizontal: space.md },
  heroCore: { width: size.avatarLg + space.md, height: size.avatarLg + space.md, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
});
