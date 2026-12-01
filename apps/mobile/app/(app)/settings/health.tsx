// Safety check. Summary hero (Beacon dot + Bricolage sentence), problems first in their
// own group with an inline Fix, then the passing checks collapsed. Build/server row in developer builds only.
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { runDiagnostics, type DiagnosticItem } from "../../../src/health/diagnostics";
import { formatTime, t, tn } from "../../../src/i18n";
import {
  openAppSettings,
  openBatterySettings,
  requestForegroundLocation,
  requestNotifications,
} from "../../../src/permissions";
import { isSosOpen, useIncident } from "../../../src/store/incident";
import { makeStyles, radius, size, space, useTheme } from "../../../src/theme";
import {
  AppBar,
  Beacon,
  Divider,
  HealthRow,
  ListGroup,
  OutlineButton,
  ROW_DIVIDER_INSET,
  Screen,
  SectionHeader,
  Skeleton,
  Text,
  TextButton,
  type IconName,
  type SafetyStatus,
} from "../../../src/ui";

const DEV_ONLY_ROWS = new Set(["build"]);

export default function SafetyCheckScreen() {
  const router = useRouter();
  const th = useTheme();
  const s = useStyles();
  const [lastRun, setLastRun] = useState<number | null>(null);
  const sosOpen = useIncident((st) => isSosOpen(st.current));
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<DiagnosticItem[]>([]);
  const [overall, setOverall] = useState<SafetyStatus | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const rep = await runDiagnostics();
      setItems(rep.items);
      setOverall(rep.overall);
      setLastRun(Date.now());
    } catch {
      /* keep the last result */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleFix = async (item: DiagnosticItem) => {
    switch (item.fixAction) {
      case "request_location":
        await requestForegroundLocation();
        break;
      case "request_notifications":
        await requestNotifications();
        break;
      case "open_battery_settings":
        await openBatterySettings();
        break;
      case "open_settings":
        await openAppSettings();
        break;
      case "open_guardians":
        router.push("/guardians");
        return;
      case "retry_health":
        break;
    }
    void loadData();
  };

  const visible = items.filter((i) => __DEV__ || !DEV_ONLY_ROWS.has(i.id));
  // Problems first, in their own group, so nothing that needs attention sits below the fold.
  const problemItems = visible.filter((i) => !i.ok);
  const okItems = visible.filter((i) => i.ok);
  const problems = problemItems.length;
  const sos = !!overall && overall.key.startsWith("SOS");
  const title = !overall ? t("health.checking") : sos ? t("health.summarySos") : problems === 0 ? t("health.summaryReady") : tn("health.summaryProblems", problems);
  const tone = !overall ? "neutral" : sos ? "sos" : problems === 0 ? "success" : "warning";
  const [showOk, setShowOk] = useState(false);

  const row = (item: DiagnosticItem, i: number) => (
    <View key={item.id}>
      {i > 0 ? <Divider inset={ROW_DIVIDER_INSET} /> : null}
      <HealthRow
        icon={item.icon as IconName}
        label={DEV_ONLY_ROWS.has(item.id) ? `${item.label} · ${t("health.devOnly")}` : item.label}
        value={item.value}
        state={item.ok ? (item.warning ? "warning" : "ok") : "warning"}
        fix={!item.ok && item.fixAction ? { label: t("common.fix"), onPress: () => void handleFix(item) } : undefined}
      />
    </View>
  );

  return (
    <Screen
      header={<AppBar title={t("health.title")} onBack={() => router.back()} />}
      footer={<OutlineButton icon="refresh" label={t("health.runAgain")} onPress={() => void loadData()} loading={loading} fullWidth />}
    >
      <Pressable
        onPress={() => (sosOpen ? router.push("/sos") : undefined)}
        disabled={!sosOpen}
        accessibilityRole={sosOpen ? "button" : "summary"}
        accessibilityLabel={title}
        style={s.hero}
      >
        <Beacon core={size.dot * 2} tone={tone} rings={2} box={space.xxl}>
          <View style={[s.dot, { backgroundColor: th.tone(tone).solid }]} />
        </Beacon>
        <View style={s.flex}>
          <Text variant="title2" accessibilityLiveRegion="polite">
            {title}
          </Text>
          {lastRun ? (
            <Text variant="footnote" tone="tertiary" tabular>
              {t("safetyCheck.lastRun", { time: formatTime(lastRun) })}
            </Text>
          ) : null}
        </View>
      </Pressable>

      {loading && items.length === 0 ? (
        <ListGroup style={s.skeleton}>
          <Skeleton variant="row" count={5} />
        </ListGroup>
      ) : (
        <>
          {problems > 0 ? (
            <View>
              <SectionHeader title={t("safetyCheck.needsAttention")} />
              <ListGroup>{problemItems.map(row)}</ListGroup>
            </View>
          ) : null}
          {okItems.length > 0 ? (
            <View>
              <SectionHeader
                title={problems > 0 ? tn("safetyCheck.okGroup", okItems.length) : tn("safetyCheck.allOk", okItems.length)}
                right={
                  problems > 0 ? (
                    <TextButton label={showOk ? t("safetyCheck.hide") : t("safetyCheck.allChecks")} onPress={() => setShowOk((v) => !v)} />
                  ) : undefined
                }
              />
              {problems === 0 || showOk ? <ListGroup>{okItems.map(row)}</ListGroup> : null}
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  flex: { flex: 1, gap: space.hairline },
  hero: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs },
  dot: { width: size.dot * 2, height: size.dot * 2, borderRadius: radius.pill },
  skeleton: { padding: space.md },
}));
