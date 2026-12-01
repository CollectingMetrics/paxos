// Onboarding Step 5 · Add First Guardian.
import { useState } from "react";
import { Share, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import type { GuardianDTO } from "../../src/api/types";
import { markOnboardingDone } from "../../src/db/onboarding";
import { createGuardian } from "../../src/guardians/service";
import { t } from "../../src/i18n";
import { space } from "../../src/theme";
import {
  Card,
  ErrorBanner,
  LinkStatusChip,
  PermissionStepScreen,
  PhoneField,
  Text,
  TextField,
  TonalButton,
  useToast,
  type StepAction,
} from "../../src/ui";

export default function Onboarding5GuardianScreen() {
  const router = useRouter();
  const { show: showToast } = useToast();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [createdGuardian, setCreatedGuardian] = useState<GuardianDTO | null>(null);

  function validate(): boolean {
    let valid = true;
    if (!name.trim()) {
      setNameError(t("guardians.add.errors.name"));
      valid = false;
    } else {
      setNameError(null);
    }

    if (phone.trim()) {
      const cleaned = phone.replace(/\D/g, "");
      if (cleaned.length !== 10 || !/^[6-9]/.test(cleaned)) {
        setPhoneError(t("guardians.add.errors.phone"));
        valid = false;
      } else {
        setPhoneError(null);
      }
    } else {
      setPhoneError(null);
    }

    return valid;
  }

  async function handleSave() {
    setServerError(null);
    if (!validate()) return;

    setSaving(true);
    try {
      const fullPhone = phone.trim() ? `+91${phone.replace(/\D/g, "")}` : undefined;
      const created = await createGuardian({ name: name.trim(), phone: fullPhone });
      setCreatedGuardian(created);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setServerError(e.message || t("onboarding.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleShareTelegram() {
    if (!createdGuardian?.telegramLink) return;
    const msg = t("guardians.detail.shareMessage", {
      guardianName: createdGuardian.name,
      telegramLink: createdGuardian.telegramLink,
    });
    try {
      await Share.share({
        message: msg,
        title: t("guardians.detail.shareTitle"),
      });
    } catch {
      /* ignore dismiss */
    }
  }

  async function handleFinish() {
    await markOnboardingDone();
    showToast(t("onboarding.finishedToast"), { tone: "success" });
    router.replace("/(app)/home");
  }

  const primary: StepAction = createdGuardian
    ? {
        label: t("onboarding.guardian.finish"),
        onPress: handleFinish,
      }
    : {
        label: t("guardians.add.submit"),
        onPress: handleSave,
        loading: saving,
      };

  const secondary: StepAction | undefined = createdGuardian
    ? undefined
    : {
        label: t("onboarding.guardian.skip"),
        onPress: handleFinish,
      };

  return (
    <PermissionStepScreen
      step={6}
      total={6}
      icon="account-plus-outline"
      title={t("onboarding.guardian.title")}
      body={t("onboarding.guardian.body")}
      status={createdGuardian ? "granted" : "pending"}
      primary={primary}
      secondary={secondary}
      onBack={() => router.back()}
    >
      {createdGuardian ? (
        <Card style={s.card}>
          <Text variant="headline">{createdGuardian.name}</Text>
          <LinkStatusChip linked={createdGuardian.linked} />
          <Text variant="subhead" tone="secondary">
            {t("onboarding.guardianLinkBody", { name: createdGuardian.name })}
          </Text>
          <View style={s.actionRow}>
            <TonalButton
              label={t("common.shareLink")}
              icon="share-variant"
              onPress={handleShareTelegram}
            />
          </View>
        </Card>
      ) : (
        <View style={s.form}>
          {serverError && <ErrorBanner message={serverError} />}
          <TextField
            label={t("guardians.add.nameLabel")}
            placeholder={t("guardians.add.namePlaceholder")}
            value={name}
            onChangeText={(v) => {
              setName(v);
              if (nameError) setNameError(null);
            }}
            error={nameError ?? undefined}
          />
          <PhoneField
            label={t("guardians.add.phoneLabelOptional")}
            placeholder={t("register.phonePlaceholder")}
            value={phone}
            onChangeText={(v) => {
              setPhone(v);
              if (phoneError) setPhoneError(null);
            }}
            helper={t("guardians.add.phoneHelper")}
            error={phoneError ?? undefined}
          />
        </View>
      )}
    </PermissionStepScreen>
  );
}

const s = StyleSheet.create({
  card: {
    marginTop: space.md,
    gap: space.sm,
  },
  actionRow: {
    marginTop: space.sm,
  },
  form: {
    marginTop: space.md,
    gap: space.md,
  },
});
