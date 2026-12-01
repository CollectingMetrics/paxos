// Share live location screen: teal Beacon hero, the sentence
// "Share your live location until 11:57 PM", duration chips, who can see it; while live a timer and the last update.
import { useEffect, useMemo, useState } from "react";
import { Share, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { formatTime, t } from "../../src/i18n";
import { openAppSettings, requestForegroundLocation } from "../../src/permissions";
import {
  formatMinutesLeft,
  getShareMessage,
  startShare,
  stopShare,
} from "../../src/share";
import { useConnectivity } from "../../src/store/connectivity";
import { useIncident } from "../../src/store/incident";
import { usePermissions } from "../../src/store/permissions";
import { useTracking } from "../../src/store/tracking";
import { radius, size, space, useTheme } from "../../src/theme";
import {
  AppBar,
  Banner,
  Beacon,
  ConfirmDialog,
  ErrorBanner,
  Icon,
  ListGroup,
  ListRow,
  OfflineBanner,
  OutlineButton,
  PermissionCard,
  PrimaryButton,
  Screen,
  SegmentedChips,
  StatusLabel,
  Text,
  TonalButton,
  useToast,
  type SegmentedOption,
} from "../../src/ui";

const DURATION_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 30, label: t("share.durations.m30") },
  { value: 60, label: t("share.durations.h1") },
  { value: 120, label: t("share.durations.h2") },
  { value: 240, label: t("share.durations.h4") },
];

export default function ShareLiveLocationScreen() {
  const router = useRouter();
  const th = useTheme();
  const { show: showToast } = useToast();

  const share = useTracking((s) => s.share);
  const lastFix = useTracking((s) => s.lastFix);
  const lastUploadOkAt = useTracking((s) => s.lastUploadOkAt);

  const fgLocation = usePermissions((s) => s.fgLocation);
  const precise = usePermissions((s) => s.precise);
  const bgLocation = usePermissions((s) => s.bgLocation);

  const isConnected = useConnectivity((s) => s.isConnected);
  const isInternetReachable = useConnectivity((s) => s.isInternetReachable);
  const isOffline = isConnected === false || isInternetReachable === false;

  const currentIncident = useIncident((s) => s.current);
  const isSosActive =
    !!currentIncident &&
    currentIncident.status !== "RESOLVED" &&
    currentIncident.status !== "CANCELLED";

  const [duration, setDuration] = useState<number>(120);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [showStopDialog, setShowStopDialog] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Ticking timer for live minutes left and last update seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 5_000);
    return () => clearInterval(timer);
  }, []);

  const endsAtDate = useMemo(
    () => new Date(now + duration * 60_000),
    [now, duration]
  );

  async function handleStart() {
    setStartError(null);
    setStarting(true);
    try {
      const res = await startShare(duration);
      try {
        await Share.share({
          message: getShareMessage(res.url, res.expiresAt),
          title: t("share.shareTitle"),
        });
      } catch {
        /* share sheet dismiss is fine */
      }
    } catch (err: unknown) {
      const e = err as { message?: string };
      setStartError(e.message || t("share.startFailed"));
    } finally {
      setStarting(false);
    }
  }

  async function handleShareAgain() {
    if (!share) return;
    try {
      await Share.share({
        message: getShareMessage(share.url, share.expiresAt),
        title: t("share.shareTitle"),
      });
    } catch {
      /* ignore dismiss */
    }
  }

  async function handleCopyLink() {
    if (!share) return;
    try {
      await Share.share({
        message: share.url,
        title: t("share.shareTitle"),
      });
      showToast(t("share.linkCopied"), { tone: "success" });
    } catch {
      /* ignore dismiss */
    }
  }

  async function handleStopConfirm() {
    setStopping(true);
    try {
      await stopShare();
      setShowStopDialog(false);
      showToast(t("share.stoppedToast"), { tone: "info" });
    } finally {
      setStopping(false);
    }
  }

  // Last update text
  const lastUpdateText = useMemo(() => {
    if (!lastUploadOkAt) return t("home.share.noUpdateYet");
    const seconds = Math.max(0, Math.round((now - lastUploadOkAt) / 1000));
    if (seconds < 60) {
      const acc = lastFix?.acc ? Math.round(lastFix.acc) : null;
      return acc !== null ? t("share.lastUpdate", { seconds, accuracy: acc }) : t("share.lastUpdateNoAcc", { seconds });
    }
    return t("share.stale", { minutes: Math.floor(seconds / 60) });
  }, [lastUploadOkAt, lastFix, now]);

  const setupBlocked = starting || isOffline || fgLocation !== "granted";

  return (
    <Screen
      header={<AppBar variant="compact" title={t("share.title")} onBack={() => router.back()} />}
      footer={
        share ? (
          <>
            <PrimaryButton label={t("share.shareAgain")} icon="share-variant" onPress={handleShareAgain} fullWidth />
            <View style={s.row}>
              <TonalButton label={t("share.copyLink")} icon="content-copy" onPress={handleCopyLink} style={s.flex} />
              <OutlineButton label={t("share.stop")} icon="stop" disabled={isSosActive} onPress={() => setShowStopDialog(true)} style={s.flex} />
            </View>
          </>
        ) : (
          <PrimaryButton
            label={t("share.start")}
            loadingLabel={t("share.starting")}
            onPress={handleStart}
            loading={starting}
            disabled={setupBlocked}
            fullWidth
          />
        )
      }
    >
      {/* Teal Beacon hero: the "live" metaphor. Static (Beacon only SOS pulses). */}
      <View style={s.hero}>
        <Beacon core={HERO} tone="success" box={HERO * 2} intensity={share ? 1 : 0.7}>
          <View style={[s.heroCore, { backgroundColor: share ? th.c.success.fill : th.c.success.soft }]}>
            <Icon name="map-marker-radius" size={size.iconLg} color={share ? th.c.onFill : th.c.success.base} />
          </View>
        </Beacon>
      </View>

      {share ? (
        <>
          {isSosActive ? <Banner tone="info" message={t("share.sosActive")} /> : null}
          <View style={s.copy}>
            <StatusLabel tone="success" label={t("share.liveNow")} />
            <Text variant="title1" accessibilityRole="header">
              {t("share.activeTitle")}
            </Text>
            <View style={s.timerRow}>
              <Text variant="timer" tabular>
                {t("share.minutesLeft", { minutes: formatMinutesLeft(share.expiresAt) })}
              </Text>
              <Text variant="subhead" tone="secondary" tabular>
                {t("share.endsAt", { time: formatTime(share.expiresAt) })}
              </Text>
            </View>
          </View>
          <ListGroup>
            <ListRow icon="crosshairs-gps" iconTone="success" title={lastUpdateText} />
          </ListGroup>
          {isSosActive ? (
            <Text variant="footnote" tone="tertiary" align="center">
              {t("share.stopDisabledSos")}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <View style={s.copy}>
            <Text variant="title1" accessibilityRole="header">
              {t("share.heroTitle", { time: formatTime(endsAtDate) })}
            </Text>
          </View>

          {isOffline ? <OfflineBanner message={t("share.offline")} /> : null}

          {fgLocation !== "granted" ? (
            <PermissionCard kind="location" onFix={() => void requestForegroundLocation()} />
          ) : !precise ? (
            <PermissionCard kind="precise" onFix={() => void openAppSettings()} />
          ) : null}

          {bgLocation !== "granted" ? <Banner tone="warning" message={t("share.backgroundWarning")} /> : null}
          {startError ? <ErrorBanner message={startError} /> : null}

          <View style={s.duration}>
            <Text variant="footnoteStrong" tone="secondary">
              {t("share.durationLabel")}
            </Text>
            <SegmentedChips options={DURATION_OPTIONS} value={duration} onChange={setDuration} accessibilityLabel={t("share.durationLabel")} />
          </View>

          <ListGroup>
            <ListRow icon="link-variant" iconTone="accent" title={t("share.whoTitle")} subtitle={t("share.whoBody")} />
          </ListGroup>
        </>
      )}

      <ConfirmDialog
        visible={showStopDialog}
        title={t("share.stopDialog.title")}
        body={t("share.stopDialog.body")}
        confirmLabel={t("share.stopDialog.confirm")}
        cancelLabel={t("share.stopDialog.cancel")}
        confirmTone="danger"
        confirmLoading={stopping}
        onConfirm={handleStopConfirm}
        onCancel={() => setShowStopDialog(false)}
      />
    </Screen>
  );
}

const HERO = size.avatarLg + space.md;

const s = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: "row", gap: space.xs },
  hero: { alignItems: "center", paddingTop: space.sm },
  heroCore: { width: HERO, height: HERO, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  copy: { gap: space.xs },
  timerRow: { flexDirection: "row", alignItems: "baseline", gap: space.sm, flexWrap: "wrap" },
  duration: { gap: space.sm, paddingTop: space.xs },
});
