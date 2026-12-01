// Onboarding Step 2 · Background Location.
import { useState } from "react";
import { useRouter } from "expo-router";
import { t } from "../../src/i18n";
import { requestBackgroundLocation } from "../../src/permissions";
import { usePermissions } from "../../src/store/permissions";
import { PermissionStepScreen, type StepAction } from "../../src/ui";

export default function Onboarding2BackgroundScreen() {
  const router = useRouter();
  const bgLocation = usePermissions((s) => s.bgLocation);
  const [requesting, setRequesting] = useState(false);

  const isGranted = bgLocation === "granted";

  function handleAdvance() {
    router.push("/(onboarding)/notifications");
  }

  async function handleRequest() {
    setRequesting(true);
    try {
      const res = await requestBackgroundLocation();
      if (res === "granted") {
        handleAdvance();
      }
    } finally {
      setRequesting(false);
    }
  }

  const primary: StepAction = isGranted
    ? {
        label: t("common.continue"),
        onPress: handleAdvance,
      }
    : {
        label: t("onboarding.background.primary"),
        onPress: handleRequest,
        loading: requesting,
      };

  const secondary: StepAction | undefined = isGranted
    ? undefined
    : {
        label: t("onboarding.background.skip"),
        onPress: handleAdvance,
      };

  return (
    <PermissionStepScreen
      step={2}
      total={6}
      icon="map-marker-radius"
      title={t("onboarding.background.title")}
      body={t("onboarding.background.body")}
      hint={t("onboarding.background.hint")}
      status={isGranted ? "granted" : "pending"}
      primary={primary}
      secondary={secondary}
      onBack={() => router.back()}
    />
  );
}
