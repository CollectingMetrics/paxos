// Dev-only UI gallery: every UI-kit component in every state, on the real phone.
// Theme: follows the system, or force one with a deep link: safetrack:///gallery?theme=light | dark.
// Not linked from user screens.
import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { formatElapsed, formatTime, strings, t, tn } from "../../src/i18n";
// Auth screens are guarded while signed in; the gallery renders them for visual review only.
import LoginScreen from "../(auth)/login";
import RegisterScreen from "../(auth)/register";
import WelcomeScreen from "../(auth)/welcome";
import { makeStyles, radius, size, space, ThemeScope, themes, type ThemeName } from "../../src/theme";
import {
  AppBar,
  Avatar,
  Badge,
  Banner,
  Button,
  Call112Button,
  Card,
  cardStyles,
  ConfirmDialog,
  CountdownOverlay,
  CountdownRing,
  DeliveryList,
  Divider,
  EmptyState,
  ErrorBanner,
  ErrorState,
  GuardianRow,
  GuardiansSummary,
  HealthRow,
  KeyValueRow,
  LinkStatusChip,
  ListRow,
  LoadingState,
  OfflineBanner,
  OutlineButton,
  PasswordField,
  PermissionCard,
  PhoneField,
  PrimaryButton,
  SafetyStatusBar,
  Screen,
  SectionHeader,
  SegmentedChips,
  ShareCard,
  Sheet,
  Skeleton,
  SosActionBar,
  SosButton,
  SosHoldButton,
  SosLocationLine,
  SosResolvedHero,
  SosStatusHeader,
  StatusDot,
  StatusLabel,
  StatusTimeline,
  StepList,
  StepperHeader,
  Text,
  TextButton,
  TextField,
  TonalButton,
  ToastProvider,
  useToast,
  type SafetyStatus,
  type TimelineIncidentStatus,
} from "../../src/ui";

const g = strings.gallery;
const now = Date.now();
const min = 60_000;

const STATUSES: SafetyStatus[] = [
  { key: "SOS_PENDING", text: t("status.SOS_PENDING", { n: 4 }) },
  { key: "SOS_ACTIVE", text: t("status.SOS_ACTIVE", { statusTitle: t("sos.status.ACKNOWLEDGED.title") }) },
  { key: "SOS_UNDELIVERED", text: t("status.SOS_UNDELIVERED") },
  { key: "PROBLEM_CRITICAL", text: t("status.problem.locationOff") },
  { key: "OFFLINE", text: t("status.OFFLINE", { n: 12 }) },
  { key: "PROBLEM_MINOR", text: t("status.problem.noGuardians"), more: 2 },
  { key: "SHARING", text: t("status.SHARING", { time: formatTime(now + 90 * min) }) },
  { key: "READY", text: tn("status.READY", 2) },
];

const TIMELINE_STATUSES: TimelineIncidentStatus[] = ["PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE", "RESOLVED"];
const EVENTS = [
  { id: 1, type: "CREATED", at: now - 9 * min },
  { id: 2, type: "ACTIVATED", at: now - 9 * min + 5000 },
  { id: 3, type: "ACKNOWLEDGED", at: now - 7 * min },
  { id: 4, type: "NOTE", at: now - 6 * min, note: t("sos.status.ACKNOWLEDGED.subtitle") },
  { id: 5, type: "EN_ROUTE", at: now - 4 * min },
  { id: 6, type: "RESOLVED", at: now - min },
];

const DURATIONS = [
  { value: 30, label: t("share.durations.m30") },
  { value: 60, label: t("share.durations.h1") },
  { value: 120, label: t("share.durations.h2") },
  { value: 240, label: t("share.durations.h4") },
];

const useStyles = makeStyles((th) => ({
  root: { flex: 1, backgroundColor: th.c.bg },
  section: { gap: space.sm, paddingBottom: space.xl },
  center: { alignItems: "center", gap: space.sm },
  // A slice of the SOS place: full-bleed sos.surface, rounded only so it reads as a sample inside the gallery.
  sosPlace: { backgroundColor: th.c.sos.surface, borderRadius: radius.lg, overflow: "hidden" },
  sosPad: { paddingHorizontal: space.gutter, paddingVertical: space.lg, gap: space.lg },
  overlayBox: { height: 720 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: space.md, alignItems: "center" },
  row: { flexDirection: "row", gap: space.sm, alignItems: "center" },
  flex1: { flex: 1 },
  footerStack: { gap: space.sm },
  sosContent: { gap: space.md, paddingTop: space.sm },
  offHero: { gap: space.sm, paddingTop: space.lg },
  quote: { flexDirection: "row", backgroundColor: themes.sos.c.surface, borderRadius: radius.md, overflow: "hidden" },
  rail: { width: space.xxs, backgroundColor: themes.sos.c.sos.text },
  quoteBody: { flex: 1, padding: space.md, gap: space.xs },
}));

function Section({ title, children }: { title: string; children: ReactNode }) {
  const s = useStyles();
  return (
    <View style={s.section}>
      <Text variant="title2" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

const noop = () => undefined;

function GalleryBody() {
  const s = useStyles();
  const toast = useToast();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("98765");
  const [password, setPassword] = useState("");
  const [duration, setDuration] = useState(120);
  const [statusIdx, setStatusIdx] = useState(7);
  const [timelineIdx, setTimelineIdx] = useState(2);
  const [countdownEnd, setCountdownEnd] = useState(() => Date.now() + 5000);
  const [triggers, setTriggers] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState(false);

  const pulseLoading = () => {
    setLoading(true);
    setTimeout(() => setLoading(false), 1500);
  };

  return (
    <Screen keyboard header={<AppBar title={g.title} onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))} />}>
      <Section title={g.sections.sos}>
        <Text variant="subhead" tone="secondary" align="center">
          {hint ? t("sosButton.hint") : t("home.sosCaption")}
        </Text>
        <View style={s.center}>
          <SosHoldButton
            onHintChange={setHint}
            onTrigger={() => {
              setTriggers((n) => n + 1);
              toast.show(g.triggered, { tone: "danger" });
            }}
          />
          <Call112Button onPress={noop} />
          <Text variant="footnote" tone="tertiary" tabular>{`× ${triggers}`}</Text>
          <SosHoldButton onTrigger={noop} disabled size={160} showHint={false} />
        </View>
      </Section>

      <Section title={g.sections.status}>
        {STATUSES.map((st) => (
          <SafetyStatusBar key={st.key} status={st} onPress={noop} />
        ))}
        <SafetyStatusBar status={STATUSES[statusIdx]!} onPress={() => setStatusIdx((i) => (i + 1) % STATUSES.length)} />
        <SafetyStatusBar status={STATUSES[7]!} onPress={noop} loading />
      </Section>

      <Section title={g.sections.countdown}>
        <View style={[s.sosPlace, s.overlayBox]}>
          <CountdownOverlay endsAt={countdownEnd} onCancel={() => toast.show(t("sos.resolved.cancelled.title"))} onCall112={noop} />
        </View>
        <View style={[s.sosPlace, s.sosPad, s.center]}>
          <CountdownRing endsAt={countdownEnd} size={160} haptic={false} />
        </View>
        <TonalButton label={g.resetCountdown} icon="refresh" onPress={() => setCountdownEnd(Date.now() + 5000)} fullWidth />
      </Section>

      <Section title={g.sections.timeline}>
        <ThemeScope scheme="sos">
          <View style={[s.sosPlace, s.sosPad]}>
            <SosStatusHeader
              status="ACKNOWLEDGED"
              since={t("sos.sinceTime", { time: formatTime(now - 9 * min) })}
              elapsed="9:00"
              reach={tn("sos.reach.sent", 2, { n: 2, m: 2 })}
            />
            <Card>
              <StatusTimeline status={TIMELINE_STATUSES[timelineIdx]!} events={EVENTS} />
              <TextButton label={TIMELINE_STATUSES[timelineIdx]!} onPress={() => setTimelineIdx((i) => (i + 1) % TIMELINE_STATUSES.length)} />
            </Card>
            <Card>
              <DeliveryList
                items={[
                  { id: "1", guardianName: g.sampleGuardian1, state: "delivered" },
                  { id: "2", guardianName: g.sampleGuardian2, state: "sending" },
                  { id: "3", guardianName: g.sampleGuardian3, state: "failed" },
                  { id: "4", guardianName: g.sampleName, state: "notLinked" },
                ]}
                onSms={noop}
              />
            </Card>
            <SosLocationLine text={t("sos.location.ok", { seconds: 4 })} />
            <SosLocationLine stale text={t("sos.location.stale", { seconds: 45 })} />
            <Banner tone="danger" message={`**${t("sosFlow.notSentYet")}** · ${t("sosFlow.notSentBody")}`} />
            <SosActionBar onCall112={noop} onImSafe={() => setDialog(true)} />
          </View>
        </ThemeScope>
        <ThemeScope scheme="sos">
          <View style={[s.sosPlace, s.sosPad]}>
            <SosStatusHeader status="ACTIVE" />
            <Card>
              <StatusTimeline status="ACTIVE" events={EVENTS.slice(0, 2)} />
            </Card>
            <SosStatusHeader status="EN_ROUTE" />
          </View>
        </ThemeScope>
        <Card>
          <StatusTimeline status="RESOLVED" events={EVENTS} compact />
        </Card>
        <SosResolvedHero outcome="safe" />
        <SosResolvedHero outcome="cancelled" />
        <SosResolvedHero outcome="resolved" outcomeLabel={t("sos.outcome.ASSISTED")} />
      </Section>

      <Section title={g.sections.delivery}>
        <Card>
          <DeliveryList
            items={[
              { id: "1", guardianName: g.sampleGuardian1, state: "delivered" },
              { id: "2", guardianName: g.sampleGuardian2, state: "sending" },
              { id: "3", guardianName: g.sampleGuardian3, state: "failed" },
              { id: "4", guardianName: g.sampleName, state: "notLinked" },
            ]}
          />
        </Card>
        <Card>
          <DeliveryList items={[]} />
        </Card>
      </Section>

      <Section title={g.sections.buttons}>
        <PrimaryButton label={t("register.submit")} onPress={pulseLoading} loading={loading} loadingLabel={t("register.submitting")} fullWidth />
        <PrimaryButton label={t("home.share.start")} onPress={noop} disabled fullWidth />
        <TonalButton icon="content-copy" label={t("common.copyLink")} onPress={noop} fullWidth />
        <OutlineButton label={t("register.logInInstead")} onPress={noop} fullWidth />
        <SosButton icon="phone" label={t("common.call112")} onPress={noop} fullWidth />
        <View style={s.row}>
          <Button variant="primary" size="sm" label={t("common.fix")} onPress={noop} />
          <Button variant="tonal" size="sm" label={t("home.share.start")} onPress={noop} />
          <Button variant="outline" size="sm" label={t("common.tryAgain")} onPress={noop} />
        </View>
        <View style={s.center}>
          <TextButton label={t("register.logInInstead")} onPress={noop} />
          <TextButton danger label={t("settings.logOut")} onPress={noop} />
        </View>
        <ThemeScope scheme="sos">
          <View style={[s.sosPlace, s.sosPad]}>
            <PrimaryButton size="xl" label={t("sos.countdown.cancel")} onPress={noop} fullWidth />
            <OutlineButton size="lg" icon="phone" label={t("common.call112")} onPress={noop} fullWidth />
            <TonalButton icon="message-text" label={t("sos.delivery.sms")} onPress={noop} fullWidth />
          </View>
        </ThemeScope>
      </Section>

      <Section title={g.sections.fields}>
        <TextField label={t("register.nameLabel")} value={name} onChangeText={setName} autoComplete="name" autoCapitalize="words" returnKeyType="next" />
        <PhoneField label={t("register.phoneLabel")} value={phone} onChangeText={setPhone} error={phone.length === 10 ? null : t("register.errors.phone")} />
        <PasswordField label={t("register.passwordLabel")} value={password} onChangeText={setPassword} helper={t("register.passwordHelper")} />
        <TextField label={t("guardians.add.nameLabel")} value="" onChangeText={noop} placeholder={t("guardians.add.namePlaceholder")} disabled />
        <SegmentedChips options={DURATIONS} value={duration} onChange={setDuration} accessibilityLabel={t("share.durationLabel")} />
        <Text variant="footnote" tone="secondary" tabular>
          {t("share.endsAt", { time: formatTime(Date.now() + duration * min) })}
        </Text>
        <SegmentedChips options={DURATIONS} value={60} onChange={noop} accessibilityLabel={t("share.durationLabel")} disabled />
      </Section>

      <Section title={g.sections.cards}>
        <ShareCard onStart={pulseLoading} starting={loading} onManage={noop} />
        <ShareCard onStart={noop} onManage={noop} startDisabled startDisabledReason={t("home.share.offlineHelper")} />
        <ShareCard share={{ expiresAt: now + 90 * min }} updatedAgo={t("time.secondsAgo", { n: 8 })} onStart={noop} onManage={noop} />
        <ShareCard share={{ expiresAt: now + 90 * min }} sosActive onStart={noop} onManage={noop} />
        <GuardiansSummary linked={2} total={3} names={[g.sampleGuardian1, g.sampleGuardian2, g.sampleGuardian3]} onPress={noop} onAdd={noop} />
        <GuardiansSummary linked={0} total={0} onPress={noop} onAdd={noop} />
        <Card title={t("guardians.detail.details")} right={<LinkStatusChip linked={false} size="lg" />}>
          <Text variant="body" tone="secondary">
            {t("guardians.detail.step1", { name: g.sampleGuardian1 })}
          </Text>
        </Card>
        <Card tone="success">
          <Text variant="subhead">{t("guardians.detail.testSent", { name: g.sampleGuardian1, time: formatTime(now) })}</Text>
        </Card>
      </Section>

      <Section title={g.sections.rows}>
        <Card style={cardStyles.flush}>
          <GuardianRow guardian={{ name: g.sampleGuardian1, phone: "9876504321", linked: true }} onPress={noop} />
          <Divider inset={space.md + space.xl2 + space.sm} />
          <GuardianRow guardian={{ name: g.sampleGuardian2, phone: null, linked: false }} onPress={noop} />
        </Card>
        <SectionHeader title={t("settings.sections.safety")} />
        <Card style={cardStyles.flush}>
          <ListRow icon="stethoscope" title={t("settings.safetyCheck")} statusDot={{ tone: "success", label: t("health.summaryReady") }} onPress={noop} />
          <Divider inset={space.md + space.lg + space.sm} />
          <ListRow icon="account-group" title={t("settings.guardians")} onPress={noop} />
          <Divider inset={space.md} />
          <KeyValueRow label={t("settings.phone")} value="+91 98765 04321" caption={t("settings.phoneCaption")} />
          <Divider inset={space.md} />
          <ListRow icon="logout" title={t("settings.logOut")} danger onPress={noop} chevron={false} />
        </Card>
        <Card style={cardStyles.flush}>
          <HealthRow icon="server-network" label={t("health.rows.server.label")} value={t("health.rows.server.ok", { ms: 120 })} state="ok" />
          <HealthRow
            icon="map-marker"
            label={t("health.rows.location.label")}
            value={t("health.rows.location.whileUsing")}
            state="warning"
            fix={{ label: t("health.rows.location.fix"), onPress: noop }}
          />
          <HealthRow
            icon="crosshairs-gps"
            label={t("health.rows.gps.label")}
            value={t("health.rows.gps.problem")}
            state="error"
            fix={{ label: t("health.rows.gps.fix"), onPress: noop }}
          />
          <HealthRow icon="tray-arrow-up" label={t("health.rows.queue.label")} state="loading" />
          <HealthRow
            icon="cellphone"
            label={t("health.rows.app.label")}
            value={t("health.rows.app.value", { version: "1.0.0", build: 1, apiHost: "localhost" })}
            state="info"
          />
        </Card>
        <View style={s.wrapRow}>
          <StatusLabel status="PENDING" label={t("sos.status.PENDING.title")} />
          <StatusLabel status="ACTIVE" filled label={t("sos.status.ACTIVE.title")} />
          <StatusLabel status="ACKNOWLEDGED" label={t("sos.timeline.acknowledged")} />
          <StatusLabel status="EN_ROUTE" label={t("sos.timeline.enRoute")} />
          <StatusLabel status="RESOLVED" label={t("sos.timeline.resolved")} />
          <StatusLabel status="CANCELLED" label={t("sos.status.CANCELLED.title")} />
        </View>
        <View style={s.wrapRow}>
          <LinkStatusChip linked />
          <LinkStatusChip linked={false} />
          <Badge label={3} />
          <Badge label={1} tone="danger" />
          <StatusDot tone="info" />
          <StatusDot tone="success" />
          <StatusDot tone="danger" pulse />
          <Avatar initials="PR" />
          <Avatar initials="AM" size={size.avatarSm} />
        </View>
      </Section>

      <Section title={g.sections.banners}>
        <ErrorBanner message={t("errors.network")} action={{ label: t("common.tryAgain"), onPress: noop }} />
        <OfflineBanner pending={4} />
        <OfflineBanner message={t("share.offline")} />
        <Banner tone="warning" message={t("share.backgroundWarning")} action={{ label: t("common.fix"), onPress: noop }} />
        <Banner
          tone="info"
          message={t("guardians.add.noPhoneWarning", { name: g.sampleGuardian2 })}
          action={{ label: t("guardians.add.addNumber"), onPress: noop }}
          secondaryAction={{ label: t("guardians.add.saveAnyway"), onPress: noop }}
        />
        <Banner tone="success" message={t("guardians.detail.testSent", { name: g.sampleGuardian1, time: formatTime(now) })} />
        <Banner tone="neutral" message={t("sos.endOffline")} />
        <PermissionCard kind="location" onFix={noop} />
        <PermissionCard kind="background" onFix={noop} />
      </Section>

      <Section title={g.sections.states}>
        <Card>
          <EmptyState
            icon="account-heart"
            title={t("guardians.list.emptyTitle")}
            body={t("guardians.list.emptyBody")}
            action={{ label: t("guardians.list.addGuardian"), onPress: noop }}
          />
        </Card>
        <Card>
          <ErrorState message={t("guardians.list.loadError")} onRetry={noop} />
        </Card>
        <Card>
          <LoadingState label={t("a11y.loading")} />
        </Card>
        <Skeleton variant="bar" />
        <Skeleton variant="row" count={2} />
        <Skeleton variant="card" />
        <Skeleton variant="line" width="70%" />
      </Section>

      <Section title={g.sections.onboarding}>
        <Card style={cardStyles.flush}>
          <StepperHeader step={2} onBack={noop} onSkip={noop} skipLabel={t("onboarding.background.skip")} />
        </Card>
        <Card>
          <StepList steps={strings.onboarding.battery.steps} />
        </Card>
      </Section>

      <Section title={g.sections.overlays}>
        <TonalButton label={g.openSheet} onPress={() => setSheet(true)} fullWidth />
        <TonalButton label={g.openDialog} onPress={() => setDialog(true)} fullWidth />
        <TonalButton label={g.showToast} onPress={() => toast.show(t("share.stoppedToast"), { tone: "success" })} fullWidth />
      </Section>

      <Section title={g.sections.type}>
        <Text variant="display">{t("app.name")}</Text>
        <Text variant="title1">{t("sos.status.EN_ROUTE.title")}</Text>
        <Text variant="title2">{t("home.share.title")}</Text>
        <Text variant="headline">{t("guardians.add.title")}</Text>
        <Text variant="body">{t("welcome.tagline")}</Text>
        <Text variant="bodyStrong">{t("welcome.tagline")}</Text>
        <Text variant="subhead" tone="secondary">
          {t("privacy.whenBody")}
        </Text>
        <Text variant="footnote" tone="tertiary" tabular>
          {t("sos.since", { time: formatTime(now - 9 * min), elapsed: formatElapsed(9 * min) })}
        </Text>
        <Text variant="micro" tone="secondary">
          {t("sos.delivery.delivered")}
        </Text>
        <Text variant="button" tone="link">
          {t("register.logIn")}
        </Text>
        <Text variant="footnote" tone="secondary">
          {t("welcome.consent")}
        </Text>
      </Section>

      <Sheet
        visible={sheet}
        title={t("onboarding.battery.title")}
        onClose={() => setSheet(false)}
        footer={<PrimaryButton label={t("onboarding.battery.primary")} onPress={() => setSheet(false)} fullWidth />}
      >
        <Text variant="body" tone="secondary">
          {t("onboarding.battery.body")}
        </Text>
        <StepList steps={strings.onboarding.battery.steps} />
      </Sheet>

      <ConfirmDialog
        visible={dialog}
        title={t("sos.endDialog.title")}
        body={t("sos.endDialog.body")}
        cancelLabel={t("sos.endDialog.keep")}
        confirmLabel={t("sos.endDialog.confirm")}
        defaultAction="cancel"
        onCancel={() => setDialog(false)}
        onConfirm={() => setDialog(false)}
      />
    </Screen>
  );
}

function Root() {
  const s = useStyles();
  return (
    <View style={s.root}>
      <GalleryBody />
    </View>
  );
}

/** Dev-only route: release builds go through the boot router "/" (gates –), never straight to Home. */
export default function UiGalleryScreen() {
  if (!__DEV__) return <Redirect href="/" />;
  return <Gallery />;
}

/**
 * Full-screen previews of the SOS place with sample data (no store, no engine, nothing is sent):
 * safetrack:///gallery?preview=sos-active | sos-end | sos-offline. Mirrors app/(app)/sos/{index,offline}.tsx layouts.
 */
function SosPreview({ kind }: { kind: string }) {
  const s = useStyles();
  const [endsAt] = useState(() => Date.now() + 60_000);
  if (kind === "sos-countdown") {
    return (
      <Screen sos edges={["top", "bottom"]} scroll={false} padded={false}>
        <CountdownOverlay endsAt={endsAt} totalMs={60_000} onCancel={noop} onCall112={noop} />
      </Screen>
    );
  }
  const delivered = kind === "sos-active-sent";
  const footer =
    kind === "sos-offline" ? (
      <>
        <PrimaryButton size="xl" icon="message-text" label={tn("sos.offline.openSms", 1)} onPress={noop} fullWidth />
        <SosButton size="lg" icon="phone" label={t("sos.offline.call112")} onPress={noop} fullWidth />
        <View style={s.row}>
          <TextButton label={t("sosFlow.fallback.viewStatus")} onPress={noop} style={s.flex1} />
        </View>
      </>
    ) : (
      <View style={s.footerStack}>
        <View style={s.row}>
          <TonalButton size="lg" icon="phone" label={t("sos.callGuardian", { name: g.sampleGuardian3 })} onPress={noop} style={s.flex1} />
          <TonalButton size="lg" icon="message-text" label={t("sos.delivery.smsShort")} onPress={noop} style={s.flex1} />
        </View>
        <SosActionBar onCall112={noop} onImSafe={noop} />
      </View>
    );
  return (
    <Screen sos edges={["top", "bottom"]} contentStyle={s.sosContent} footer={footer}>
      {kind === "sos-offline" ? (
        <>
          <View style={s.offHero}>
            <View style={s.row}>
              <StatusDot tone="success" />
              <Text variant="footnoteStrong" tone="secondary">
                {t("sosFlow.fallback.title.NO_GUARDIANS")}
              </Text>
            </View>
            <Text variant="title1">{t("sosFlow.fallback.heading")}</Text>
            <Text variant="body" tone="secondary">
              {t("sosFlow.fallback.body.NO_GUARDIANS")}
            </Text>
            <Text variant="subhead" tone="success">
              {t("sos.offline.sentAcked")}
            </Text>
          </View>
          <View style={s.quote}>
            <View style={s.rail} />
            <View style={s.quoteBody}>
              <Text variant="footnoteStrong" tone="secondary">
                {t("sos.offline.previewTitle")}
              </Text>
              <Text variant="subhead" tabular>
                {t("sosFlow.sms.body", { firstName: g.sampleName, age: "12 s", lat: "12.97160", lng: "77.59460", acc: 8, battery: " Battery 64%.", call: "" })}
              </Text>
            </View>
          </View>
        </>
      ) : (
        <>
          <SosStatusHeader
            status="ACTIVE"
            since={t("sos.sinceTime", { time: formatTime(now - 72_000) })}
            elapsed="1:12"
            title={delivered ? undefined : t("sos.teamAlerted")}
            reach={delivered ? tn("sos.reach.sent", 2, { n: 1, m: 2 }) : t("sos.reach.noneLinked")}
          />
          <Card>
            <Text variant="footnoteStrong" tone="secondary">
              {t("sos.timeline.title")}
            </Text>
            <StatusTimeline status="ACTIVE" events={[{ type: "ACTIVATED", at: now - 67_000 }]} />
            <Divider />
            <SosLocationLine text={t("sos.location.ok", { seconds: 8 })} />
          </Card>
          <Card>
            <DeliveryList
              items={
                delivered
                  ? [
                      { id: "1", guardianName: g.sampleGuardian1, state: "delivered" },
                      { id: "2", guardianName: g.sampleGuardian2, state: "sending" },
                    ]
                  : [{ id: "3", guardianName: g.sampleGuardian3, state: "notLinked" }]
              }
            />
          </Card>
          <ConfirmDialog
            visible={kind === "sos-end"}
            title={t("sos.endDialog.title")}
            body={t("sos.endDialog.body")}
            confirmLabel={t("sos.endDialog.confirm")}
            cancelLabel={t("sos.endDialog.keep")}
            confirmTone="danger"
            defaultAction="cancel"
            onConfirm={noop}
            onCancel={noop}
          />
        </>
      )}
    </Screen>
  );
}

function Gallery() {
  const { theme, preview } = useLocalSearchParams<{ theme?: string; preview?: string }>();
  const forced: ThemeName | null = theme === "light" || theme === "dark" ? theme : null;
  const body = (
    <ToastProvider>
      <Stack.Screen options={{ headerShown: false }} />
      {preview === "welcome" ? (
        <WelcomeScreen />
      ) : preview === "login" ? (
        <LoginScreen />
      ) : preview === "register" ? (
        <RegisterScreen />
      ) : preview ? (
        <SosPreview kind={preview} />
      ) : (
        <Root />
      )}
    </ToastProvider>
  );
  return forced ? <ThemeScope scheme={forced}>{body}</ThemeScope> : body;
}
