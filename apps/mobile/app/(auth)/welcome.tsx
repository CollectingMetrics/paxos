// Welcome. Bricolage wordmark over a static low-alpha red Beacon, the value sentence, three
// bullets, periwinkle Create account + outline Log in in the thumb zone, and the SOS escape hatch as a red row.
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { t } from "../../src/i18n";
import { openSmsFallback } from "../../src/sos/smsFallback";
import { makeStyles, radius, size, space, useTheme } from "../../src/theme";
import {
  Banner,
  Beacon,
  Icon,
  OutlineButton,
  PrimaryButton,
  Screen,
  SosButton,
  Text,
  TonalButton,
  type IconName,
} from "../../src/ui";

const BULLETS: readonly { icon: IconName; key: "welcome.bulletLive" | "welcome.bulletSos" | "welcome.bulletTelegram" }[] = [
  { icon: "map-marker-radius", key: "welcome.bulletLive" },
  { icon: "gesture-tap-hold", key: "welcome.bulletSos" },
  { icon: "send", key: "welcome.bulletTelegram" },
];

export default function WelcomeScreen() {
  const router = useRouter();
  const th = useTheme();
  const s = useStyles();
  const [escapeOpen, setEscapeOpen] = useState(false);
  const [escapeMsg, setEscapeMsg] = useState<string | null>(null);

  // Same escape hatch as Log in. Works signed out and offline (cached guardians + profile).
  async function handleEscapeSms() {
    setEscapeMsg(null);
    const r = await openSmsFallback();
    if (r.reason === "NO_PHONES") setEscapeMsg(t("sosFlow.loginEscape.noPhones"));
    else if (r.reason === "NOT_AVAILABLE") setEscapeMsg(t("sosFlow.loginEscape.noSms"));
  }

  return (
    <Screen
      footer={
        <>
          <PrimaryButton label={t("welcome.createAccount")} onPress={() => router.push("/(auth)/register")} fullWidth />
          <OutlineButton label={t("welcome.haveAccount")} onPress={() => router.push("/(auth)/login")} fullWidth />
          <Text variant="footnote" tone="tertiary" align="center" style={s.consent}>
            {t("welcome.consent")}
          </Text>
        </>
      }
    >
      {/* Login hero (Beacon): a static, low-alpha red Beacon behind the wordmark. Decorative only. */}
      <View style={s.hero}>
        <Beacon core={HERO_CORE} tone="sos" intensity={0.55} box={HERO_CORE * 1.6} style={s.beacon}>
          <View style={[s.mark, { backgroundColor: th.c.sos.fill }]} accessible={false} importantForAccessibility="no-hide-descendants">
            <Icon name="shield-check" size={size.iconLg} color={th.c.onFill} filled />
          </View>
        </Beacon>
        <Text variant="display" accessibilityRole="header">
          {t("welcome.title")}
        </Text>
        <Text variant="title2" tone="secondary" style={s.tagline}>
          {t("welcome.tagline")}
        </Text>
      </View>

      <View style={s.bullets}>
        {BULLETS.map((b) => (
          <View key={b.key} style={s.bullet}>
            <View style={[s.tile, { backgroundColor: th.c.accentSoft }]}>
              <Icon name={b.icon} size={size.iconSm} color={th.c.accent} />
            </View>
            <Text variant="bodyStrong" style={s.flex}>
              {t(b.key)}
            </Text>
          </View>
        ))}
      </View>

      <View style={s.escape}>
        {escapeOpen ? (
          <View style={[s.escapeCard, { backgroundColor: th.c.sos.soft }]}>
            <Text variant="title2" accessibilityRole="header">
              {t("sosFlow.loginEscape.title")}
            </Text>
            <Text variant="subhead" tone="secondary">
              {t("sosFlow.loginEscape.body")}
            </Text>
            {escapeMsg ? <Banner tone="warning" message={escapeMsg} /> : null}
            <SosButton icon="phone" label={t("sosFlow.loginEscape.call112")} onPress={() => void Linking.openURL("tel:112").catch(() => undefined)} fullWidth />
            <TonalButton icon="message-text" label={t("sosFlow.loginEscape.sms")} onPress={() => void handleEscapeSms()} fullWidth />
          </View>
        ) : (
          <Pressable
            onPress={() => setEscapeOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t("welcome.escapeLink")}
            style={({ pressed }) => [s.escapeRow, pressed && { backgroundColor: th.c.sos.soft }]}
          >
            <Icon name="alert-circle" size={size.iconSm} color={th.c.sos.text} />
            <Text variant="button" tone="sos" style={s.flex}>
              {t("welcome.escapeLink")}
            </Text>
            <Icon name="chevron-right" size={size.iconSm} color={th.c.sos.text} />
          </Pressable>
        )}
      </View>
    </Screen>
  );
}

const HERO_CORE = size.avatarLg;

const useStyles = makeStyles(() => ({
  flex: { flex: 1 },
  hero: { gap: space.sm, paddingTop: space.lg },
  beacon: { marginBottom: space.sm },
  mark: { width: HERO_CORE, height: HERO_CORE, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  tagline: { maxWidth: size.proseMax },
  bullets: { gap: space.md, paddingTop: space.xl },
  bullet: { flexDirection: "row", alignItems: "center", gap: space.md },
  tile: { width: space.xl2, height: space.xl2, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  escape: { flex: 1, justifyContent: "flex-end", paddingTop: space.xl },
  escapeRow: {
    minHeight: size.touchMin,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
  },
  escapeCard: { borderRadius: radius.md, padding: space.md, gap: space.sm },
  consent: { paddingTop: space.xxs },
}));
