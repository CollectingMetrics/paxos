// SOS resolved / cancelled. Back on the normal theme: "it's over". Teal static Beacon,
// truthful outcome sentence, and a stepper with real steps only.
import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { t } from "../../../src/i18n";
import { useGuardians } from "../../../src/store/guardians";
import { useIncident } from "../../../src/store/incident";
import { makeStyles, radius, size, space } from "../../../src/theme";
import { PrimaryButton, Screen, SosResolvedHero, StatusTimeline, Text, type ResolvedOutcome } from "../../../src/ui";

const OUTCOMES = ["SAFE", "ASSISTED", "FALSE_ALARM", "ESCALATED_112"] as const;
type OutcomeKey = (typeof OUTCOMES)[number];

export default function SosResolvedScreen() {
  const router = useRouter();
  const s = useStyles();
  const params = useLocalSearchParams<{ outcome?: string }>();
  const incident = useIncident((st) => st.current);
  const linked = useGuardians((st) => st.guardians.filter((g) => g.linked).length);

  const rawOutcome = params.outcome ?? "safe";
  const outcome: ResolvedOutcome =
    rawOutcome === "cancelled" || rawOutcome === "late" || rawOutcome === "resolved" ? rawOutcome : "safe";

  // The server outcome as a human sentence ("A responder helped you."), never the raw enum.
  const outcomeKey = incident?.outcome;
  const outcomeLabel = OUTCOMES.includes(outcomeKey as OutcomeKey)
    ? t(`sos.outcome.${outcomeKey as OutcomeKey}`)
    : t("sos.outcome.unknown");

  const handleBackHome = () => {
    useIncident.getState().clear();
    router.replace("/(app)/home");
  };

  // Only mention guardians when at least one is linked on Telegram.
  const baseBody = t(`sos.resolved.${outcome}.body`, { outcome: outcomeLabel });
  const body = (outcome === "safe" || outcome === "late") && linked > 0 ? `${baseBody} ${t("sos.resolved.guardiansTold")}` : baseBody;

  const events = incident?.events ?? [];
  const showTimeline = events.length > 0 && outcome !== "cancelled";

  return (
    <Screen
      edges={["top", "bottom"]}
      footer={<PrimaryButton label={t("sos.resolved.backHome")} onPress={handleBackHome} fullWidth />}
    >
      <View style={showTimeline ? s.hero : s.heroCentered}>
        <SosResolvedHero outcome={outcome} body={body} />
      </View>

      {showTimeline ? (
        <View style={s.card}>
          <Text variant="footnoteStrong" tone="secondary" accessibilityRole="header">
            {t("sos.resolved.timelineTitle")}
          </Text>
          <StatusTimeline
            status={incident?.status ?? "RESOLVED"}
            events={events}
            compact
            endLabel={outcome === "safe" || outcome === "late" ? t("sos.timeline.markedSafe") : undefined}
          />
        </View>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((th) => ({
  hero: { paddingTop: space.xl },
  heroCentered: { flexGrow: 1, justifyContent: "center", paddingBottom: space.xxl },
  card: {
    backgroundColor: th.c.surface,
    borderRadius: radius.md,
    borderWidth: th.name === "light" ? size.hairline : 0,
    borderColor: th.c.border,
    padding: space.md,
    gap: space.sm,
  },
}));
