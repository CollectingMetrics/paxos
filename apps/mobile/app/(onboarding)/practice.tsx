// Onboarding step 5 · Practise the SOS hold (audit add #3). LOCAL ONLY: no engine, no network, nothing is sent.
// The user feels the 1.5 s hold + haptics, then sees a preview of the SOS countdown labelled "Practice — nothing was sent".
import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { t } from "../../src/i18n";
import { makeStyles, radius, size, space, ThemeScope, themes, useTheme } from "../../src/theme";
import {
  Beacon,
  CountdownRing,
  Icon,
  PrimaryButton,
  Screen,
  SosHoldButton,
  StepperHeader,
  Text,
  TextButton,
  useCountdown,
} from "../../src/ui";

const PRACTICE_MS = 5000;
const RING = 160;

/** SOS-surface preview of the countdown. Ends on a check, never a "sending" spinner. */
function PracticeCountdown({ endsAt, onAgain }: { endsAt: number; onAgain: () => void }) {
  const s = useStyles();
  const countdown = useCountdown(endsAt);
  return (
    <ThemeScope scheme="sos">
      <View style={s.preview} accessibilityLiveRegion="polite">
        <Text variant="footnoteStrong" tone="secondary" align="center">
          {t("onboarding.practice.label")}
        </Text>
        {countdown.done ? (
          <PracticeDone />
        ) : (
          <CountdownRing endsAt={endsAt} totalMs={PRACTICE_MS} size={RING} countdownState={countdown} />
        )}
        <Text variant="subhead" tone="secondary" align="center">
          {countdown.done ? t("onboarding.practice.done") : t("onboarding.practice.countdownBody")}
        </Text>
        <TextButton label={t("onboarding.practice.again")} icon="refresh" onPress={onAgain} />
      </View>
    </ThemeScope>
  );
}

/** Success in haven teal inside a static Beacon (onboarding brief). */
function PracticeDone() {
  const th = themes.light;
  const s = useStyles();
  return (
    <View style={s.doneBox}>
      <Beacon core={size.avatarLg + space.md} tone="success" rings={2}>
        <View style={[s.doneCore, { backgroundColor: th.c.success.fill }]}>
          <Icon name="check" size={size.iconHero - space.xs} color={th.c.onFill} />
        </View>
      </Beacon>
    </View>
  );
}

export default function OnboardingPracticeScreen() {
  const router = useRouter();
  const th = useTheme();
  const s = useStyles();
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [hint, setHint] = useState(false);

  const next = () => router.push("/(onboarding)/guardian");

  return (
    <Screen
      header={<StepperHeader step={5} total={6} onBack={() => router.back()} onSkip={next} skipLabel={t("onboarding.practice.skip")} />}
      footer={<PrimaryButton label={t("common.continue")} onPress={next} fullWidth />}
    >
      <View style={s.copy}>
        <Text variant="title1" accessibilityRole="header">
          {t("onboarding.practice.title")}
        </Text>
        <Text variant="body" tone="secondary">
          {t("onboarding.practice.body")}
        </Text>
        <View style={s.safeRow}>
          <Icon name="shield-check" size={size.iconSm} color={th.c.success.base} />
          <Text variant="footnote" tone="secondary" style={s.flex}>
            {t("onboarding.practice.safe")}
          </Text>
        </View>
      </View>

      <View style={s.stage}>
        {endsAt === null ? (
          <>
            <View style={s.ringRoom}>
              <SosHoldButton onTrigger={() => setEndsAt(Date.now() + PRACTICE_MS)} onHintChange={setHint} halo={false} rings={2} />
            </View>
            <Text variant="subhead" tone="secondary" align="center" accessibilityLiveRegion="polite">
              {hint ? t("sosButton.hint") : t("onboarding.practice.caption")}
            </Text>
          </>
        ) : (
          <PracticeCountdown key={endsAt} endsAt={endsAt} onAgain={() => setEndsAt(null)} />
        )}
      </View>
    </Screen>
  );
}

const useStyles = makeStyles((th) => ({
  flex: { flex: 1 },
  copy: { gap: space.xs, paddingTop: space.lg },
  safeRow: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingTop: space.xxs },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.xs, paddingVertical: space.sm },
  ringRoom: { height: size.sosButton * (size.beaconRings[1] - 0.06), alignItems: "center", justifyContent: "center" },
  preview: {
    alignSelf: "stretch",
    alignItems: "center",
    gap: space.md,
    backgroundColor: th.c.sos.surface,
    borderRadius: radius.lg,
    paddingVertical: space.lg,
    paddingHorizontal: space.md,
  },
  doneBox: { width: RING, height: RING, alignItems: "center", justifyContent: "center" },
  doneCore: { width: size.avatarLg + space.md, height: size.avatarLg + space.md, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
}));
