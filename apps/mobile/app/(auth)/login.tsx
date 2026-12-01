// Log in. Primary pill sticks above the keyboard; SOS escape hatch stays reachable signed out.
import { useState } from "react";
import { Linking, View } from "react-native";
import { useRouter } from "expo-router";
import { loginWith } from "../../src/auth/actions";
import { isOnboardingDone } from "../../src/db/onboarding";
import { t } from "../../src/i18n";
import { openSmsFallback } from "../../src/sos/smsFallback";
import { makeStyles, radius, space, useTheme } from "../../src/theme";
import {
  AppBar,
  Banner,
  ErrorBanner,
  PasswordField,
  PrimaryButton,
  Screen,
  SosButton,
  Text,
  TextButton,
  TextField,
  TonalButton,
} from "../../src/ui";

export default function LoginScreen() {
  const router = useRouter();
  const th = useTheme();
  const s = useStyles();
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");

  const [loginError, setLoginError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function validate(): boolean {
    let valid = true;
    if (!loginId.trim()) {
      setLoginError(t("login.errors.loginEmpty"));
      valid = false;
    } else {
      setLoginError(null);
    }
    if (!password) {
      setPasswordError(t("login.errors.passwordEmpty"));
      valid = false;
    } else {
      setPasswordError(null);
    }
    return valid;
  }

  // SOS escape hatch. Works signed out and offline (cached guardians + cached profile).
  const [escapeMsg, setEscapeMsg] = useState<string | null>(null);
  async function handleEscapeSms() {
    setEscapeMsg(null);
    const r = await openSmsFallback();
    if (r.reason === "NO_PHONES") setEscapeMsg(t("sosFlow.loginEscape.noPhones"));
    else if (r.reason === "NOT_AVAILABLE") setEscapeMsg(t("sosFlow.loginEscape.noSms"));
  }

  async function handleLogin() {
    setServerError(null);
    if (!validate()) return;

    setSubmitting(true);
    try {
      const raw = loginId.trim();
      const formatted = /^\d{10}$/.test(raw) ? `+91${raw}` : raw;

      const user = await loginWith(formatted, password);

      if (user.role === "RESPONDER") {
        setServerError(t("login.errors.responder"));
        return;
      }

      router.replace((await isOnboardingDone()) ? "/(app)/home" : "/(onboarding)/location");
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      setServerError(e.status === 401 ? t("login.errors.mismatch") : e.message || t("login.failed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen
      keyboard
      header={<AppBar title={t("login.title")} onBack={() => router.back()} />}
      footer={
        <PrimaryButton
          label={t("login.submit")}
          loadingLabel={t("login.submitting")}
          onPress={handleLogin}
          loading={submitting}
          fullWidth
        />
      }
    >
      {serverError ? <ErrorBanner message={serverError} /> : null}

      <TextField
        label={t("login.loginLabel")}
        placeholder={t("login.loginPlaceholder")}
        value={loginId}
        onChangeText={(v) => {
          setLoginId(v);
          if (loginError) setLoginError(null);
        }}
        error={loginError ?? undefined}
        autoCapitalize="none"
        autoComplete="username"
        keyboardType="email-address"
      />

      <PasswordField
        label={t("login.passwordLabel")}
        placeholder={t("login.passwordPlaceholder")}
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          if (passwordError) setPasswordError(null);
        }}
        error={passwordError ?? undefined}
        returnKeyType="go"
        onSubmitEditing={() => void handleLogin()}
      />

      <Text variant="footnote" tone="tertiary">
        {t("login.forgot")}
      </Text>

      <View style={s.registerRow}>
        <Text variant="subhead" tone="secondary">
          {t("login.newPrompt")}
        </Text>
        <TextButton label={t("login.createAccount")} onPress={() => router.push("/(auth)/register")} />
      </View>

      <View style={[s.escape, { backgroundColor: th.c.sos.soft }]}>
        <Text variant="title2" accessibilityRole="header">
          {t("sosFlow.loginEscape.title")}
        </Text>
        <Text variant="subhead" tone="secondary">
          {t("sosFlow.loginEscape.body")}
        </Text>
        {escapeMsg ? <Banner tone="warning" message={escapeMsg} /> : null}
        <SosButton
          icon="phone"
          label={t("sosFlow.loginEscape.call112")}
          accessibilityLabel={t("a11y.call112")}
          onPress={() => void Linking.openURL("tel:112").catch(() => undefined)}
          fullWidth
        />
        <TonalButton icon="message-text" label={t("sosFlow.loginEscape.sms")} onPress={() => void handleEscapeSms()} fullWidth />
      </View>
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  registerRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xxs },
  // "In danger?" as a sos.soft banner panel (Beacon brief): red Call 112 + tonal Text my guardians.
  escape: { marginTop: space.lg, borderRadius: radius.md, padding: space.md, gap: space.sm },
}));
