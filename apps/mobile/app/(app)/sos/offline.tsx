// SOS SMS fallback screen. Reached automatically when the SOS can't get out online.
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { t, tn } from "../../../src/i18n";
import { autoOpenSmsOnce, cancelSos } from "../../../src/sos/engine";
import { buildSmsBody, getSmsContext, guardianPhones, openSmsFallback } from "../../../src/sos/smsFallback";
import { useSosScreenGuards } from "../../../src/sos/useSosScreenGuards";
import { useGuardians } from "../../../src/store/guardians";
import { isSosOpen, useIncident } from "../../../src/store/incident";
import { useTracking } from "../../../src/store/tracking";
import { radius, space, themes } from "../../../src/theme";
import { Banner, PrimaryButton, Screen, SosButton, StatusDot, Text, TextButton } from "../../../src/ui";

export default function SosOfflineScreen() {
  const router = useRouter();
  const incident = useIncident((s) => s.current);
  const guardians = useGuardians((s) => s.guardians);
  const lastFix = useTracking((s) => s.lastFix);
  const [opening, setOpening] = useState(false);
  const [returned, setReturned] = useState(false);
  const [noSms, setNoSms] = useState(false);
  const [preview, setPreview] = useState("");

  const open = isSosOpen(incident);
  useSosScreenGuards(open);

  const reason = incident?.fallback?.reason ?? "OFFLINE";
  const phones = guardians.map((g) => g.phone).filter(Boolean);
  const acked = !!incident?.serverAcked;
  const canCancel = open && (incident?.status === null || incident?.status === "PENDING") && incident?.phase !== "CANCEL_QUEUED";

  // Preview = the exact SMS (last fix + its age).
  useEffect(() => {
    let alive = true;
    void getSmsContext().then((ctx) => alive && setPreview(buildSmsBody(ctx)));
    return () => {
      alive = false;
    };
  }, [lastFix, incident?.battery]);

  // The composer opens automatically once per incident when the SOS can't get out (the engine may already have done
  // it). With NO_GUARDIANS the online alert was delivered, so SMS is only offered, never opened for her.
  const offerOnly = reason === "NO_GUARDIANS" && acked;
  useEffect(() => {
    if (!offerOnly) void autoOpenSmsOnce();
  }, [offerOnly]);

  // SOS closed while here → resolved.
  useEffect(() => {
    if (!incident) router.replace("/(app)/home");
    else if (incident.phase === "CANCELLED" || incident.phase === "CANCELLED_LOCAL") router.replace("/(app)/sos/resolved?outcome=cancelled");
    else if (incident.phase === "RESOLVED") router.replace("/(app)/sos/resolved?outcome=resolved");
  }, [incident, router]);

  // The online alert finally landed (it was only unreachable): go back to the status screen.
  useEffect(() => {
    if (!acked || !open || (reason !== "OFFLINE" && reason !== "NO_ACK")) return;
    const id = setTimeout(() => router.replace("/(app)/sos"), 1500);
    return () => clearTimeout(id);
  }, [acked, open, reason, router]);

  const handleOpenSms = async () => {
    setOpening(true);
    const r = await openSmsFallback();
    setOpening(false);
    if (r.reason === "NOT_AVAILABLE") setNoSms(true);
    if (r.success) setReturned(true);
  };

  const handleCall112 = () => {
    void Linking.openURL("tel:112").catch(() => {});
  };

  // "Opening status…" only when the screen really will return to /sos (OFFLINE / NO_ACK).
  const returning = reason === "OFFLINE" || reason === "NO_ACK";
  const statusLine = acked ? (returning ? t("sos.offline.sentOpening") : t("sos.offline.sentAcked")) : t("sos.offline.waiting");
  const hasPhones = guardianPhones().length > 0;
  const showSms = hasPhones && !noSms;

  return (
    <Screen
      sos
      edges={["top", "bottom"]}
      contentStyle={s.content}
      footer={
        <>
          {showSms ? (
            <PrimaryButton
              size="xl"
              icon="message-text"
              label={tn("sos.offline.openSms", phones.length)}
              onPress={handleOpenSms}
              loading={opening}
              fullWidth
            />
          ) : null}
          <SosButton size="lg" icon="phone" label={t("sos.offline.call112")} accessibilityLabel={t("a11y.call112")} onPress={handleCall112} fullWidth />
          {open || canCancel ? (
            <View style={s.links}>
              {open ? <TextButton label={t("sosFlow.fallback.viewStatus")} onPress={() => router.replace("/(app)/sos")} style={s.flex} /> : null}
              {canCancel ? (
                <TextButton
                  label={t("sosFlow.fallback.cancel")}
                  onPress={() => {
                    void cancelSos();
                    router.replace("/(app)/sos");
                  }}
                  style={s.flex}
                />
              ) : null}
            </View>
          ) : null}
        </>
      }
    >
      <View style={s.hero}>
        <View style={s.reasonRow} accessibilityLiveRegion="polite">
          <StatusDot tone={acked ? "success" : "warning"} />
          <Text variant="footnoteStrong" tone="secondary" style={s.flex}>
            {t(`sosFlow.fallback.title.${reason}`)}
          </Text>
        </View>
        <Text variant="title1" accessibilityRole="header">
          {t("sosFlow.fallback.heading")}
        </Text>
        <Text variant="body" tone="secondary">
          {t(`sosFlow.fallback.body.${reason}`)}
        </Text>
        <Text variant="subhead" tone={acked ? "success" : "warning"} accessibilityLiveRegion="polite">
          {statusLine}
        </Text>
      </View>

      {showSms ? (
        <View style={s.quote}>
          <View style={s.rail} />
          <View style={s.quoteBody}>
            <Text variant="footnoteStrong" tone="secondary">
              {t("sos.offline.previewTitle")}
            </Text>
            <Text variant="subhead" tabular>
              {preview}
            </Text>
          </View>
        </View>
      ) : (
        <Banner tone="warning" message={noSms ? t("sos.offline.noSms") : t("sos.offline.noPhones")} />
      )}

      {returned ? (
        <Text variant="footnote" tone="secondary" align="center">
          {t("sos.offline.returned")}
        </Text>
      ) : null}
    </Screen>
  );
}

const sosC = themes.sos.c;
const s = StyleSheet.create({
  flex: { flex: 1 },
  content: { gap: space.lg, paddingTop: space.lg },
  hero: { gap: space.sm },
  reasonRow: { flexDirection: "row", alignItems: "center", gap: space.xxs },
  quote: { flexDirection: "row", backgroundColor: sosC.surface, borderRadius: radius.md, overflow: "hidden" },
  rail: { width: space.xxs, backgroundColor: sosC.sos.text },
  quoteBody: { flex: 1, padding: space.md, gap: space.xs },
  links: { flexDirection: "row", gap: space.xs },
});
