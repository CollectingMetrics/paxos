// Create account. Inline validation on blur; primary pill sticks above the keyboard.
import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { registerWith } from "../../src/auth/actions";
import { t } from "../../src/i18n";
import { space } from "../../src/theme";
import { AppBar, ErrorBanner, PasswordField, PhoneField, PrimaryButton, Screen, Text, TextButton, TextField } from "../../src/ui";

export default function RegisterScreen() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");

  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function validateName(): boolean {
    if (name.trim().length < 2) {
      setNameError(t("register.errors.name"));
      return false;
    }
    setNameError(null);
    return true;
  }

  function validatePhone(): boolean {
    const cleaned = phone.replace(/\D/g, "");
    if (cleaned.length !== 10 || !/^[6-9]/.test(cleaned)) {
      setPhoneError(t("register.errors.phone"));
      return false;
    }
    setPhoneError(null);
    return true;
  }

  function validatePassword(): boolean {
    if (password.length < 8) {
      setPasswordError(t("register.errors.password"));
      return false;
    }
    setPasswordError(null);
    return true;
  }

  async function handleRegister() {
    setServerError(null);
    const validName = validateName();
    const validPhone = validatePhone();
    const validPass = validatePassword();
    if (!validName || !validPhone || !validPass) return;

    setSubmitting(true);
    try {
      await registerWith({ name: name.trim(), phone: `+91${phone.replace(/\D/g, "")}`, password });
      router.replace("/(onboarding)/location");
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      if (e.code === "PHONE_TAKEN") setPhoneError(t("register.errors.phoneTaken"));
      else setServerError(e.message || t("register.failed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen
      keyboard
      header={<AppBar title={t("register.title")} onBack={() => router.back()} />}
      footer={
        <PrimaryButton
          label={t("register.submit")}
          loadingLabel={t("register.submitting")}
          onPress={handleRegister}
          loading={submitting}
          fullWidth
        />
      }
    >
      {serverError ? <ErrorBanner message={serverError} /> : null}

      <TextField
        label={t("register.nameLabel")}
        placeholder={t("register.namePlaceholder")}
        value={name}
        onChangeText={(v) => {
          setName(v);
          if (nameError) setNameError(null);
        }}
        onBlur={validateName}
        error={nameError ?? undefined}
        autoCapitalize="words"
        autoComplete="name"
      />

      <PhoneField
        label={t("register.phoneLabel")}
        placeholder={t("register.phonePlaceholder")}
        value={phone}
        onChangeText={(v) => {
          setPhone(v);
          if (phoneError) setPhoneError(null);
        }}
        onBlur={validatePhone}
        error={phoneError ?? undefined}
      />

      <PasswordField
        label={t("register.passwordLabel")}
        placeholder={t("register.passwordPlaceholder")}
        helper={t("register.passwordHelper")}
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          if (passwordError) setPasswordError(null);
        }}
        onBlur={validatePassword}
        error={passwordError ?? undefined}
      />

      <View style={s.loginRow}>
        <Text variant="subhead" tone="secondary">
          {t("register.haveAccountPrompt")}
        </Text>
        <TextButton label={t("register.logIn")} onPress={() => router.replace("/(auth)/login")} />
      </View>
    </Screen>
  );
}

const s = { loginRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xxs } } as const;
