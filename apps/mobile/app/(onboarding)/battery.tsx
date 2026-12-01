// Onboarding Step 4 · Battery optimization & OEM settings.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { strings, t } from "../../src/i18n";
import {
  confirmOemStep,
  openBatterySettings,
} from "../../src/permissions";
import { usePermissions } from "../../src/store/permissions";
import { space } from "../../src/theme";
import {
  PermissionStepScreen,
  StepList,
  type StepAction,
} from "../../src/ui";

export default function Onboarding4BatteryScreen() {
  const router = useRouter();
  const isXiaomi = usePermissions((s) => s.isXiaomi);
  const batteryUnrestricted = usePermissions((s) => s.batteryUnrestricted);
  const batteryAck = usePermissions((s) => s.batteryAck);

  const [hasOpenedSettings, setHasOpenedSettings] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const isDone = batteryUnrestricted === true || batteryAck;

  function handleAdvance() {
    router.push("/(onboarding)/practice");
  }

  async function handleOpenSettings() {
    setHasOpenedSettings(true);
    await openBatterySettings();
  }

  async function handleConfirm() {
    setConfirming(true);
    try {
      await confirmOemStep("battery");
      handleAdvance();
    } finally {
      setConfirming(false);
    }
  }

  const steps = isXiaomi
    ? strings.onboarding.battery.steps
    : strings.onboarding.battery.genericSteps;

  const body = isXiaomi
    ? t("onboarding.battery.body")
    : t("onboarding.battery.genericBody");

  let primary: StepAction;
  let secondary: StepAction | undefined;

  if (isDone) {
    primary = {
      label: t("common.continue"),
      onPress: handleAdvance,
    };
  } else if (hasOpenedSettings) {
    primary = {
      label: t("onboarding.battery.confirm"),
      onPress: handleConfirm,
      loading: confirming,
    };
    secondary = {
      label: t("onboarding.battery.primary"),
      onPress: handleOpenSettings,
    };
  } else {
    primary = {
      label: t("onboarding.battery.primary"),
      onPress: handleOpenSettings,
    };
    secondary = {
      label: t("onboarding.battery.confirm"),
      onPress: handleConfirm,
      loading: confirming,
    };
  }

  return (
    <PermissionStepScreen
      step={4}
      total={6}
      icon="battery-heart-variant"
      title={t("onboarding.battery.title")}
      body={body}
      status={isDone ? "granted" : "pending"}
      primary={primary}
      secondary={secondary}
      onSkip={handleAdvance}
      skipLabel={t("onboarding.battery.skip")}
      onBack={() => router.back()}
    >
      <View style={s.stepListContainer}>
        <StepList steps={steps} />
      </View>
    </PermissionStepScreen>
  );
}

const s = StyleSheet.create({
  stepListContainer: {
    marginTop: space.md,
  },
});
