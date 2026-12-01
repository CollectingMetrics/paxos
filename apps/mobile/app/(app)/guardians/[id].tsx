// Guardian detail. Hero with avatar + Bricolage name + status (the name once),
// a genuine two-step stepper while unlinked (expired link = amber Banner with "New link"), details in a list, and
// Remove as a neutral outline (red stays reserved for danger) behind a confirm.
import { useCallback, useState } from "react";
import { Share, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { deleteGuardian, fetchGuardians, reissueLink, sendTestAlert } from "../../../src/guardians/service";
import { formatAgo, formatTime, initials, maskPhone, t } from "../../../src/i18n";
import { useGuardians } from "../../../src/store/guardians";
import { isSosOpen, useIncident } from "../../../src/store/incident";
import { makeStyles, radius, size, space, useTheme } from "../../../src/theme";
import {
  AppBar,
  Avatar,
  Banner,
  Card,
  ConfirmDialog,
  Divider,
  EmptyState,
  ErrorBanner,
  LinkStatusChip,
  ListGroup,
  ListRow,
  OutlineButton,
  PrimaryButton,
  RichText,
  ROW_DIVIDER_INSET,
  Screen,
  SectionHeader,
  Text,
  TextButton,
  TonalButton,
  useToast,
} from "../../../src/ui";

export default function GuardianDetailScreen() {
  const router = useRouter();
  const th = useTheme();
  const s = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { show: showToast } = useToast();
  const guardians = useGuardians((st) => st.guardians);
  const sosOpen = useIncident((st) => isSosOpen(st.current));
  const guardian = guardians.find((g) => g.id === id);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testSuccess, setTestSuccess] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reissuing, setReissuing] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  // Poll silently while waiting for Telegram linking.
  useFocusEffect(
    useCallback(() => {
      const timer = setInterval(() => {
        const current = useGuardians.getState().guardians.find((g) => g.id === id);
        if (current && !current.linked) void fetchGuardians({ silent: true });
      }, 5_000);
      return () => clearInterval(timer);
    }, [id]),
  );

  if (!guardian) {
    return (
      <Screen header={<AppBar title={t("guardians.detail.title")} onBack={() => router.back()} />}>
        <EmptyState icon="account-question" title={t("guardians.detail.notFound")} />
      </Screen>
    );
  }
  const g = guardian;

  const linkExpiresMs = g.linkExpiresAt ? new Date(g.linkExpiresAt).getTime() : null;
  const linkExpired = linkExpiresMs !== null && linkExpiresMs <= Date.now();
  const activeLink = g.telegramLink && !linkExpired ? g.telegramLink : null;

  async function handleShare() {
    if (!activeLink) return;
    try {
      await Share.share({
        message: t("guardians.detail.shareMessage", { guardianName: g.name, telegramLink: activeLink }),
        title: t("guardians.detail.shareTitle"),
      });
    } catch {
      /* dismissed */
    }
  }

  async function handleNewLink() {
    setLinkError(null);
    setReissuing(true);
    try {
      await reissueLink(g.id);
      showToast(t("guardians.detail.newLinkReady"), { tone: "success" });
    } catch (err: unknown) {
      const e = err as { message?: string };
      setLinkError(e.message || t("guardians.detail.newLinkFailed"));
    } finally {
      setReissuing(false);
    }
  }

  async function handleTest() {
    setTestError(null);
    setTestSuccess(null);
    setTesting(true);
    try {
      const res = await sendTestAlert(g.id);
      if (res.sent) {
        setTestSuccess(t("guardians.detail.testSent", { name: g.name, time: formatTime(Date.now()) }));
        showToast(t("guardians.detail.testSentToast"), { tone: "success" });
      } else {
        setTestError(res.error || t("guardians.detail.testFailed", { name: g.name }));
      }
    } catch (err: unknown) {
      const e = err as { message?: string };
      setTestError(e.message || t("guardians.detail.testFailedGeneric"));
    } finally {
      setTesting(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await deleteGuardian(g.id);
      showToast(t("guardians.detail.removedToast"), { tone: "neutral" });
      router.back();
    } catch (err: unknown) {
      const e = err as { message?: string };
      showToast(e.message || t("guardians.detail.removeFailed"), { tone: "danger" });
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  const otherLinked = guardians.filter((x) => x.linked && x.id !== g.id).length;
  const expiryText = linkExpiresMs ? t("guardians.detail.linkExpires", { time: formatTime(linkExpiresMs) }) : null;

  return (
    <Screen header={<AppBar variant="compact" title={t("guardians.detail.title")} onBack={() => router.back()} />}>
      {/* Hero: the name once, in display type, with its status. */}
      <View style={s.head}>
        <Avatar initials={initials(g.name)} size={size.avatarLg} tone={g.linked ? "success" : "accent"} />
        <View style={s.headText}>
          <Text variant="title1" numberOfLines={2} accessibilityRole="header">
            {g.name}
          </Text>
          <LinkStatusChip linked={g.linked} size="lg" />
        </View>
      </View>

      {testSuccess ? <Banner tone="success" message={testSuccess} /> : null}
      {testError ? <ErrorBanner message={testError} /> : null}

      {g.linked ? (
        <Card tone="success">
          <RichText variant="body">
            {g.telegramName ? t("guardians.detail.linkedAs", { telegramName: g.telegramName }) : t("guardians.detail.linked", { name: g.name })}
          </RichText>
          {g.linkedAt ? (
            <Text variant="footnote" tone="secondary" tabular>
              {t("guardians.detail.linkedSince", { ago: formatAgo(g.linkedAt) })}
            </Text>
          ) : null}
          <TonalButton
            icon="send"
            label={t("guardians.detail.sendTest")}
            loadingLabel={t("guardians.detail.sendingTest")}
            loading={testing}
            onPress={handleTest}
            fullWidth
          />
        </Card>
      ) : (
        <View style={s.steps}>
          <RichText variant="body" tone="secondary">
            {t("guardians.detail.waiting", { name: g.name })}
          </RichText>
          {/* A genuine two-step sequence, so numbered steps on a rail (Beacon Stepper). */}
          <View style={s.step}>
            <View style={s.stepRail}>
              <View style={[s.stepNum, { backgroundColor: th.c.accent }]}>
                <Text variant="micro" color={th.c.text.inverse} tabular>
                  1
                </Text>
              </View>
              <View style={[s.stepLine, { backgroundColor: th.c.border }]} />
            </View>
            <View style={s.stepBody}>
              <Text variant="headline">{t("guardians.detail.step1", { name: g.name })}</Text>
              {activeLink ? (
                <>
                  {expiryText ? (
                    <Text variant="subhead" tone="secondary" tabular>
                      {expiryText}
                    </Text>
                  ) : null}
                  <PrimaryButton icon="share-variant" label={t("guardians.detail.shareLink")} onPress={handleShare} fullWidth />
                  <TextButton icon="link-variant" label={t("guardians.detail.newLink")} onPress={handleNewLink} loading={reissuing} />
                </>
              ) : (
                <Banner
                  tone="warning"
                  message={t("guardians.detail.linkExpired")}
                  action={{ label: t("guardians.detail.newLink"), onPress: () => void handleNewLink(), loading: reissuing }}
                />
              )}
              {linkError ? <ErrorBanner message={linkError} /> : null}
            </View>
          </View>
          <View style={s.step}>
            <View style={s.stepRail}>
              <View style={[s.stepNum, { backgroundColor: th.c.surfaceRaised }]}>
                <Text variant="micro" tone="secondary" tabular>
                  2
                </Text>
              </View>
            </View>
            <View style={s.stepBody}>
              <Text variant="headline" tone="secondary">
                {t("guardians.detail.step2")}
              </Text>
              <Text variant="subhead" tone="tertiary">
                {t("guardians.detail.testDisabledHelper", { name: g.name })}
              </Text>
            </View>
          </View>
        </View>
      )}

      <View>
        <SectionHeader title={t("guardians.detail.details")} />
        <ListGroup>
          <ListRow
            icon="phone"
            title={g.phone ? maskPhone(g.phone) : t("guardians.detail.noPhone")}
            subtitle={t("guardians.detail.phoneLabel")}
          />
          {g.linked ? (
            <>
              <Divider inset={ROW_DIVIDER_INSET} />
              <ListRow
                icon="link-variant"
                title={t("guardians.detail.newLink")}
                subtitle={t("guardians.detail.noLink", { name: g.name })}
                onPress={() => void handleNewLink()}
                disabled={reissuing}
              />
            </>
          ) : null}
        </ListGroup>
      </View>
      {g.linked && linkError ? <ErrorBanner message={linkError} /> : null}
      {g.linked && activeLink ? (
        <View style={s.linkShare}>
          {expiryText ? (
            <Text variant="subhead" tone="secondary" tabular>
              {expiryText}
            </Text>
          ) : null}
          <TonalButton icon="share-variant" label={t("guardians.detail.shareLink")} onPress={handleShare} fullWidth />
        </View>
      ) : null}

      <OutlineButton icon="trash-can-outline" label={t("guardians.detail.remove")} disabled={sosOpen} onPress={() => setConfirmDelete(true)} fullWidth style={s.remove} />
      {sosOpen ? (
        <Text variant="footnote" tone="tertiary" align="center">
          {t("guardians.detail.removeBlocked")}
        </Text>
      ) : null}

      <ConfirmDialog
        visible={confirmDelete}
        title={t("guardians.detail.removeDialog.title", { name: g.name })}
        body={t("guardians.detail.removeDialog.body", { name: g.name })}
        bodyExtra={g.linked && otherLinked === 0 ? t("guardians.detail.removeDialog.lastLinked") : undefined}
        confirmLabel={t("guardians.detail.removeDialog.confirm")}
        confirmTone="danger"
        cancelLabel={t("guardians.detail.removeDialog.cancel")}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
        confirmLoading={deleting}
      />
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  head: { flexDirection: "row", alignItems: "center", gap: space.md, paddingTop: space.xs, paddingBottom: space.xs },
  headText: { flex: 1, gap: space.xs, alignItems: "flex-start" },
  steps: { gap: space.md },
  step: { flexDirection: "row", gap: space.sm },
  stepRail: { alignItems: "center", width: size.icon },
  stepNum: { width: size.icon, height: size.icon, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  stepLine: { flex: 1, width: space.hairline, marginTop: space.xxs },
  stepBody: { flex: 1, gap: space.sm, paddingBottom: space.md, alignItems: "stretch" },
  linkShare: { gap: space.sm },
  remove: { marginTop: space.lg },
}));
