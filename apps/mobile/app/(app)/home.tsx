// Home. Greeting in display type, one truthful status sentence, the Beacon SOS as the
// hero, Call 112 under it, then one sectioned panel (share live · guardians) instead of a stack of identical cards.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, View } from "react-native";
import { useDiagnosticsLoop } from "../../src/health/useDiagnosticsLoop";
import { dayPart, firstName as firstNameOf, formatAgo, formatTime, t, tn } from "../../src/i18n";
import { triggerSos } from "../../src/sos/engine";
import { useGuardians } from "../../src/store/guardians";
import { isSosOpen as isOpen, useIncident, type LocalIncident } from "../../src/store/incident";
import { useSession } from "../../src/store/session";
import { useTracking } from "../../src/store/tracking";
import { makeStyles, motion, radius, size, space, useTheme } from "../../src/theme";
import {
  Beacon,
  Call112Button,
  Divider,
  GuardiansSummary,
  Icon,
  IconButton,
  ListGroup,
  ROW_DIVIDER_INSET,
  SafetyStatusBar,
  Screen,
  ShareCard,
  SosHoldButton,
  Text,
  type SafetyStatus,
} from "../../src/ui";

type OpenStatus = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE";

/** SOS status straight from the local store, so Home is truthful before any diagnostics run. */
function sosStatus(incident: LocalIncident): SafetyStatus {
  if (incident.phase === "QUEUED" || incident.phase === "PENDING") return { key: "SOS_PENDING", text: t("sos.status.PENDING.title") };
  if (!incident.serverAcked) return { key: "SOS_UNDELIVERED", text: t("status.SOS_UNDELIVERED") };
  const st = (incident.status ?? "ACTIVE") as OpenStatus;
  return { key: "SOS_ACTIVE", text: t("status.SOS_ACTIVE", { statusTitle: t(`sos.status.${st}.title`) }) };
}

/** Diagnostics → the exact copy. */
function localise(overall: SafetyStatus, linked: number, shareEndsAt: string | null): SafetyStatus {
  switch (overall.key) {
    case "READY":
      return { key: "READY", text: tn("status.READY", linked) };
    case "SHARING":
      return { key: "SHARING", text: shareEndsAt ? t("status.SHARING", { time: formatTime(shareEndsAt) }) : t("share.activeTitle") };
    case "OFFLINE":
      return { key: "OFFLINE", text: t("status.OFFLINE_EMPTY") };
    case "PROBLEM_CRITICAL":
      return { key: "PROBLEM_CRITICAL", text: t("status.problem.locationOff") };
    case "PROBLEM_MINOR":
      return linked === 0 && !overall.more
        ? { key: "PROBLEM_MINOR", text: t("status.problem.noGuardians") }
        : { key: "PROBLEM_MINOR", text: tn("health.summaryProblems", 1 + (overall.more ?? 0)) };
    default:
      return overall;
  }
}

/** "Checking…" pill: same shape as the status pill, neutral, before the first diagnostics result. */
function CheckingPill({ onPress }: { onPress: () => void }) {
  const th = useTheme();
  const s = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t("a11y.statusBar", { text: t("health.checking") })}
      accessibilityState={{ busy: true }}
      style={({ pressed }) => [s.checking, { backgroundColor: pressed ? th.c.pressed : th.c.surfaceRaised }]}
    >
      <ActivityIndicator size="small" color={th.c.text.secondary} />
      <Text variant="footnoteStrong" tone="secondary">
        {t("health.checking")}
      </Text>
    </Pressable>
  );
}

/** While an SOS is open the hero becomes one signal-red panel with a pulsing Beacon dot + "View SOS status". */
function SosOpenCard({ status, onPress }: { status: SafetyStatus; onPress: () => void }) {
  const th = useTheme();
  const s = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${status.text}. ${t("home.viewSos")}`}
      style={({ pressed }) => [s.sosCard, { backgroundColor: pressed ? th.c.sos.pressed : th.c.sos.fill }]}
    >
      <Beacon core={size.iconHero} tone="onSos" rings={2} box={size.iconHero * 1.8}>
        <Icon name="alarm-light" size={size.iconLg} color={th.c.onFill} filled />
      </Beacon>
      <Text variant="title2" color={th.c.onFill} align="center">
        {status.text}
      </Text>
      <View style={s.sosCardAction}>
        <Text variant="button" color={th.c.sos.fill}>
          {t("home.viewSos")}
        </Text>
      </View>
    </Pressable>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const th = useTheme();
  const s = useStyles();
  const user = useSession((st) => st.user);
  const incident = useIncident((st) => st.current);
  const trackingMode = useTracking((st) => st.mode);
  const share = useTracking((st) => st.share);
  const lastUploadOkAt = useTracking((st) => st.lastUploadOkAt);
  const guardians = useGuardians((st) => st.guardians);

  // No status until diagnostics answer ("Checking…"), except an open SOS, which the store knows now.
  const [diag, setDiag] = useState<SafetyStatus | null>(null);
  const [hint, setHint] = useState(false);
  const [focused, setFocused] = useState(true);
  const [, setTick] = useState(0);

  const sosOpen = isOpen(incident);
  const linked = guardians.filter((g) => g.linked).length;
  const sharing = trackingMode === "SHARING" && !!share;

  // The idle Beacon pulse runs only while Home is on screen (and then for a few cycles).
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // Foreground-only periodic diagnostics; re-run when the tracking mode or SOS state changes.
  const { report, refresh } = useDiagnosticsLoop();
  useEffect(() => {
    if (report) setDiag(report.overall);
  }, [report]);
  useEffect(() => {
    void refresh();
  }, [refresh, trackingMode, sosOpen]);

  // "Updated 8 s ago" on the share row ticks only while sharing.
  useEffect(() => {
    if (!sharing) return;
    const iv = setInterval(() => setTick((n) => n + 1), 5_000);
    return () => clearInterval(iv);
  }, [sharing]);

  // SOS never waits. triggerSos sets the store synchronously, then we navigate immediately;
  // queueing, sending, GPS and the foreground service continue in the background.
  const handleHoldSos = () => {
    const pending = triggerSos();
    router.push("/sos");
    pending.catch(() => undefined); // the engine handles its own failures (SMS fallback)
  };

  const handleCall112 = () => {
    void Linking.openURL("tel:112").catch(() => {});
  };

  const status: SafetyStatus | null = sosOpen ? sosStatus(incident) : diag ? localise(diag, linked, share?.expiresAt ?? null) : null;
  const first = user?.name ? firstNameOf(user.name) : "";
  const part = dayPart();
  const salutation = t(
    part === "morning"
      ? "home.greetingMorning"
      : part === "afternoon"
        ? "home.greetingAfternoon"
        : part === "evening"
          ? "home.greetingEvening"
          : "home.greetingNight",
  );

  return (
    <Screen contentStyle={s.content}>
      <View style={s.top}>
        <View style={s.greet} accessible accessibilityRole="header" accessibilityLabel={first ? `${salutation}, ${first}` : salutation}>
          <Text variant="headline" tone="secondary">
            {first ? `${salutation},` : salutation}
          </Text>
          {first ? (
            <Text variant="display" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {first}
            </Text>
          ) : null}
        </View>
        <View style={[s.gear, { backgroundColor: th.c.surface, borderColor: th.c.border }]}>
          <IconButton icon="cog" accessibilityLabel={t("home.settings")} onPress={() => router.push("/settings")} color={th.c.text.secondary} />
        </View>
      </View>

      {status ? (
        <SafetyStatusBar status={status} onPress={() => (sosOpen ? router.push("/sos") : router.push("/settings/health"))} />
      ) : (
        <CheckingPill onPress={() => router.push("/settings/health")} />
      )}

      <View style={s.hero}>
        {sosOpen && status ? (
          <SosOpenCard status={status} onPress={() => router.push("/sos")} />
        ) : (
          <>
            <View style={s.ringRoom}>
              <SosHoldButton onTrigger={handleHoldSos} onHintChange={setHint} halo={focused} rings={2} />
            </View>
            <Text variant="subhead" tone="secondary" align="center" accessibilityLiveRegion="polite" style={s.caption}>
              {hint ? t("sosButton.hint") : t("home.sosCaption")}
            </Text>
          </>
        )}
      </View>

      <Call112Button onPress={handleCall112} />

      <ListGroup style={th.name === "light" ? s.panel : undefined}>
        <ShareCard
          share={sharing && share ? { expiresAt: share.expiresAt, lastUpdateAt: lastUploadOkAt } : null}
          onStart={() => router.push("/share")}
          onManage={() => router.push("/share")}
          sosActive={sosOpen}
          updatedAgo={lastUploadOkAt ? formatAgo(lastUploadOkAt) : undefined}
        />
        <Divider inset={ROW_DIVIDER_INSET} />
        <GuardiansSummary
          linked={linked}
          total={guardians.length}
          names={guardians.map((g) => g.name)}
          onPress={() => router.push("/guardians")}
          onAdd={() => router.push("/guardians/new")}
        />
      </ListGroup>
    </Screen>
  );
}

const useStyles = makeStyles((th) => ({
  content: { gap: space.md, paddingTop: space.xs, paddingBottom: space.md },
  top: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingTop: space.xs },
  greet: { flex: 1 },
  gear: { borderRadius: radius.pill, borderWidth: size.hairline },
  checking: {
    alignSelf: "flex-start",
    minHeight: space.xl2,
    borderRadius: radius.pill,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
  },
  hero: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: space.xs },
  // Layout room for the 1.7× ring at the peak of its pulse (scaleTo), so no ring ever crosses the status pill or caption.
  ringRoom: {
    height: size.sosButton * size.beaconRings[1] * motion.beaconPulse.scaleTo,
    alignItems: "center",
    justifyContent: "center",
  },
  caption: { minHeight: space.lg, paddingHorizontal: space.lg },
  panel: { borderWidth: 0 },
  sosCard: {
    alignSelf: "stretch",
    alignItems: "center",
    gap: space.sm,
    borderRadius: radius.lg,
    paddingVertical: space.xl,
    paddingHorizontal: space.md,
  },
  sosCardAction: {
    marginTop: space.xs,
    minHeight: size.buttonHeightSm + space.xs,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    backgroundColor: th.c.onFill,
    alignItems: "center",
    justifyContent: "center",
  },
}));
