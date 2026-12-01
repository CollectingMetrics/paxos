// Add guardian: modal from the bottom, close ×, two inputs, sticky primary pill.
import { useState } from "react";
import { useRouter } from "expo-router";
import { createGuardian } from "../../../src/guardians/service";
import { t } from "../../../src/i18n";
import { AppBar, ErrorBanner, PhoneField, PrimaryButton, Screen, TextField } from "../../../src/ui";

export default function AddGuardianScreen() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function validate(): boolean {
    let valid = true;
    if (!name.trim()) {
      setNameError(t("guardians.add.errors.name"));
      valid = false;
    } else {
      setNameError(null);
    }
    const cleaned = phone.replace(/\D/g, "");
    if (phone.trim() && (cleaned.length !== 10 || !/^[6-9]/.test(cleaned))) {
      setPhoneError(t("guardians.add.errors.phone"));
      valid = false;
    } else {
      setPhoneError(null);
    }
    return valid;
  }

  async function handleSave() {
    setServerError(null);
    if (!validate()) return;
    setSubmitting(true);
    try {
      const fullPhone = phone.trim() ? `+91${phone.replace(/\D/g, "")}` : undefined;
      const created = await createGuardian({ name: name.trim(), phone: fullPhone });
      router.replace(`/(app)/guardians/${created.id}?justAdded=1`);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setServerError(e.message || t("onboarding.saveFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen
      keyboard
      header={<AppBar title={t("guardians.add.title")} backIcon="close" onBack={() => router.back()} />}
      footer={
        <PrimaryButton
          label={t("guardians.add.submit")}
          loadingLabel={t("guardians.add.submitting")}
          onPress={handleSave}
          loading={submitting}
          fullWidth
        />
      }
    >
      {serverError ? <ErrorBanner message={serverError} /> : null}
      <TextField
        label={t("guardians.add.nameLabel")}
        placeholder={t("guardians.add.namePlaceholder")}
        value={name}
        onChangeText={(v) => {
          setName(v);
          if (nameError) setNameError(null);
        }}
        error={nameError ?? undefined}
        autoCapitalize="words"
      />
      <PhoneField
        label={t("guardians.add.phoneLabelOptional")}
        placeholder={t("register.phonePlaceholder")}
        helper={t("guardians.add.phoneHelper")}
        value={phone}
        onChangeText={(v) => {
          setPhone(v);
          if (phoneError) setPhoneError(null);
        }}
        error={phoneError ?? undefined}
      />
    </Screen>
  );
}
