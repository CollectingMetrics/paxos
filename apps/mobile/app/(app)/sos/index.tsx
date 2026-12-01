// SOS place. Full-bleed sos.surface with 20 dp gutters, instant, Back blocked,
// kept awake (useSosScreenGuards). Behaviour (engine wiring, fallback routing, socket-off polling) is 's.
// The header only states what the server confirmed (deliveries), the stepper only ticks real steps.
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { SOS } from "../../../src/config";
import { formatClock, formatTime, t, tn } from "../../../src/i18n";
import {
  cancelSos,
  countdownEndsAt,
  markFallbackPresented,
  markUserSafe,
  onCountdownElapsed,
  refreshIncident,
} from "../../../src/sos/engine";
import { openSmsFallback } from "../../../src/sos/smsFallback";
import { useSosScreenGuards } from "../../../src/sos/useSosScreenGuards";
import { isKnownOffline, useConnectivity } from "../../../src/store/connectivity";
import { useGuardians } from "../../../src/store/guardians";
import { isSosOpen, useIncident } from "../../../src/store/incident";
import { useTracking } from "../../../src/store/tracking";
import { radius, space, themes } from "../../../src/theme";
import {
  Banner,
  ConfirmDialog,
  CountdownOverlay,
  DeliveryList,
  Screen,
  SosActionBar,
  SosLocationLine,
  SosStatusHeader,
  StatusTimeline,
  Text,
  TonalButton,
  type DeliveryItem,
  type DeliveryState,
  type SosOpenStatus,
} from "../../../src/ui";

export default function SosScreen() {
  const router = useRouter();
  const incident = useIncident((s) => s.current);
  const guardians = useGuardians((s) => s.guardians);
  const lastUploadOkAt = useTracking((s) => s.lastUploadOkAt);
  const uploadBlocked = useTracking((s) => s.uploadBlocked);
  const socketState = useConnectivity((s) => s.socket);
  const offline = useConnectivity((s) => isKnownOffline(s));

  const [imSafeLoading, setImSafeLoading] = useState(false);
  const [showEndDialog, setShowEndDialog] = useState(false);

  const open = isSosOpen(incident);
  const incidentId = incident?.id ?? null;
  useSosScreenGuards(open);

  // Terminal / missing → leave the SOS place.
  const phase = incident?.phase ?? null;
  useEffect(() => {
    if (!phase) {
      router.replace("/(app)/home");
    } else if (phase === "RESOLVED") {
      router.replace("/(app)/sos/resolved?outcome=resolved");
    } else if (phase === "CANCELLED" || phase === "CANCELLED_LOCAL") {
      router.replace("/(app)/sos/resolved?outcome=cancelled");
    }
  }, [phase, router]);

  // The SMS fallback fired → show the offline/SMS screen once per incident.
  const fallbackPending = !!incident?.fallback && !incident.fallback.presented && open;
  useEffect(() => {
    if (!fallbackPending) return;
    markFallbackPresented();
    router.push("/(app)/sos/offline");
  }, [fallbackPending, router]);

  // Read-only status poll, only while the socket is not connected. Depends on id/open, not the object.
  useEffect(() => {
    if (!open || socketState === "on") return;
    const iv = setInterval(() => void refreshIncident(), SOS.pollWhenSocketOffMs);
    return () => clearInterval(iv);
  }, [incidentId, open, socketState]);

  // Location line + "Since 22:04 · 3 min" tick once per second (only the text depends on it).
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const iv = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, [open]);

  const cancelInFlight = useRef(false);

  if (!incident) return null;

  const cancelling = incident.phase === "CANCEL_QUEUED";
  const preActive = incident.status === null || incident.status === "PENDING";
  const isCountdownPhase = incident.phase === "QUEUED" || incident.phase === "PENDING" || (cancelling && preActive);
  const endsAt = countdownEndsAt(incident); // Skew-corrected server graceUntil

  const handleCancelCountdown = async () => {
    if (cancelInFlight.current) return;
    cancelInFlight.current = true;
    try {
      const res = await cancelSos();
      // "pending": stay here showing "Cancelling…"; the phase effect navigates once the server confirms.
      if (res.outcome === "cancelled") router.replace("/(app)/sos/resolved?outcome=cancelled");
      else if (res.outcome === "late") router.replace("/(app)/sos/resolved?outcome=late");
    } finally {
      cancelInFlight.current = false;
    }
  };

  const handleConfirmEndSos = async () => {
    setImSafeLoading(true);
    const res = await markUserSafe();
    setImSafeLoading(false);
    setShowEndDialog(false);
    if (res.outcome === "safe") router.replace("/(app)/sos/resolved?outcome=safe");
  };

  const handleCall112 = () => {
    void Linking.openURL("tel:112").catch(() => {});
  };

  // Never claim "sent" without a server ack.
  const countdownNote = cancelling
    ? t("sosFlow.cancelPending")
    : !incident.serverAcked && Date.now() >= endsAt
      ? t("sos.countdown.sendingNotConfirmed")
      : undefined;

  if (isCountdownPhase) {
    return (
      <Screen sos edges={["top", "bottom"]} scroll={false} padded={false}>
        <CountdownOverlay
          endsAt={endsAt}
          onCancel={handleCancelCountdown}
          cancelling={cancelling}
          note={countdownNote}
          onCall112={handleCall112}
          onElapsed={onCountdownElapsed}
        />
      </Screen>
    );
  }

  const secondsAgo = lastUploadOkAt ? Math.max(0, Math.floor((Date.now() - lastUploadOkAt) / 1000)) : null;
  const isLocationStale = secondsAgo !== null && secondsAgo > 30;
  const locationText =
    secondsAgo !== null
      ? isLocationStale
        ? t("sos.location.stale", { seconds: secondsAgo })
        : t("sos.location.ok", { seconds: secondsAgo })
      : t("sos.location.waiting");

  const deliveryItems: DeliveryItem[] = guardians.map((g) => {
    const notif = incident.notifications?.find((n) => n.guardianId === g.id);
    let state: DeliveryState = "sending";
    if (!g.linked) state = "notLinked";
    else if (notif?.status === "SENT") state = "delivered";
    else if (notif?.status === "FAILED") state = "failed";
    return { id: g.id, guardianName: g.name, channel: "TELEGRAM", state };
  });

  // Truthful reach line: count only deliveries the server confirmed.
  const linkedCount = guardians.filter((g) => g.linked).length;
  const delivered = deliveryItems.filter((d) => d.state === "delivered").length;
  const failed = deliveryItems.filter((d) => d.state === "failed").length;
  const reach =
    guardians.length === 0
      ? t("sos.reach.noGuardians")
      : linkedCount === 0
        ? t("sos.reach.noneLinked")
        : delivered > 0
          ? tn("sos.reach.sent", linkedCount, { n: delivered, m: linkedCount })
          : failed === linkedCount
            ? t("sos.reach.failed")
            : t("sos.reach.sending");
  const openStatus = ((incident.status as SosOpenStatus) ?? "ACTIVE") as SosOpenStatus;
  const headerTitle = openStatus === "ACTIVE" && delivered === 0 ? t("sos.teamAlerted") : undefined;

  // "Call {guardian}": first guardian with a number, linked ones first (audit add #4). tel: only, never auto-dials.
  const callable = [...guardians].filter((g) => !!g.phone).sort((a, b) => Number(b.linked) - Number(a.linked))[0] ?? null;
  const hasPhones = guardians.some((g) => !!g.phone);

  const triggeredMs = new Date(incident.triggeredAt).getTime();
  const valid = Number.isFinite(triggeredMs);
  const since = valid ? t("sos.sinceTime", { time: formatTime(triggeredMs) }) : undefined;
  const elapsed = valid ? formatClock(Date.now() - triggeredMs) : undefined;

  return (
    <Screen
      sos
      edges={["top", "bottom"]}
      contentStyle={s.content}
      footer={
        <View style={s.footer}>
          {callable?.phone || hasPhones ? (
            <View style={s.row}>
              {callable?.phone ? (
                <TonalButton
                  size="lg"
                  icon="phone"
                  label={t("sos.callGuardian", { name: callable.name })}
                  accessibilityLabel={t("sos.callGuardianA11y", { name: callable.name })}
                  onPress={() => void Linking.openURL(`tel:${callable.phone}`).catch(() => {})}
                  style={s.flex}
                />
              ) : null}
              {hasPhones ? (
                <TonalButton size="lg" icon="message-text" label={t("sos.delivery.smsShort")} onPress={() => void openSmsFallback()} style={s.flex} />
              ) : null}
            </View>
          ) : null}
          <SosActionBar onCall112={handleCall112} onImSafe={() => setShowEndDialog(true)} imSafeLoading={imSafeLoading || cancelling} />
        </View>
      }
    >
      {incident.serverAcked ? (
        <SosStatusHeader status={openStatus} since={since} elapsed={elapsed} reach={reach} title={headerTitle} />
      ) : (
        <View style={s.notSent} accessibilityLiveRegion="polite">
          <Text variant="title1" accessibilityRole="header">
            {t("sosFlow.notSentYet")}
          </Text>
          <Text variant="body" tone="secondary">
            {t("sosFlow.notSentBody")}
          </Text>
          {since ? (
            <Text variant="footnote" tone="secondary" tabular>
              {since}
            </Text>
          ) : null}
        </View>
      )}

      {uploadBlocked === "AUTH" ? (
        <Banner
          tone="warning"
          message={t("sosFlow.signedOutBanner")}
          action={{ label: t("sosFlow.logIn"), onPress: () => router.push("/(auth)/login") }}
        />
      ) : null}
      {cancelling ? <Banner tone="neutral" message={t("sos.endOffline")} /> : null}
      {offline && incident.serverAcked ? <Banner tone="warning" message={t("sos.stale")} /> : null}

      <View style={s.card}>
        <Text variant="footnoteStrong" tone="secondary" accessibilityRole="header">
          {t("sos.timeline.title")}
        </Text>
        <StatusTimeline status={incident.serverAcked ? (incident.status ?? "ACTIVE") : "PENDING"} events={incident.events} />
        <View style={[s.divider, { backgroundColor: sosC.border }]} />
        <SosLocationLine text={locationText} stale={isLocationStale} />
      </View>
      <View style={s.card}>
        <DeliveryList items={deliveryItems} />
      </View>

      <ConfirmDialog
        visible={showEndDialog}
        title={t("sos.endDialog.title")}
        body={t("sos.endDialog.body")}
        confirmLabel={t("sos.endDialog.confirm")}
        cancelLabel={t("sos.endDialog.keep")}
        confirmTone="danger"
        defaultAction="cancel"
        confirmLoading={imSafeLoading}
        onConfirm={handleConfirmEndSos}
        onCancel={() => setShowEndDialog(false)}
      />
    </Screen>
  );
}

const sosC = themes.sos.c;
const s = StyleSheet.create({
  content: { gap: space.md, paddingTop: space.sm },
  notSent: { paddingVertical: space.md, gap: space.xs },
  card: { backgroundColor: sosC.surface, borderRadius: radius.md, padding: space.md, gap: space.sm },
  divider: { height: 1 },
  footer: { gap: space.sm },
  row: { flexDirection: "row", gap: space.sm },
  flex: { flex: 1 },
});
