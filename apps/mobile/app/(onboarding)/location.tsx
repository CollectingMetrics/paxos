// Onboarding Step 1 · Location.
import { useRef, useState } from "react";
import { useRouter } from "expo-router";
import { t } from "../../src/i18n";
import {
  openAppSettings,
  requestForegroundLocation,
} from "../../src/permissions";
import { usePermissions } from "../../src/store/permissions";
import { PermissionStepScreen, type StepAction } from "../../src/ui";

export default function Onboarding1LocationScreen() {
  const router = useRouter();
  const fgLocation = usePermissions((s) => s.fgLocation);
  const precise = usePermissions((s) => s.precise);
  const canAskAgain = usePermissions((s) => s.canAskAgain.fgLocation);

  const [requesting, setRequesting] = useState(false);
  const openedSettingsRef = useRef(false);

  const isGranted = fgLocation === "granted";
  const isBlocked = fgLocation === "blocked" || (!isGranted && !canAskAgain);
  const isPreciseMissing = isGranted && !precise;

  async function handleRequest() {
    setRequesting(true);
    try {
      const res = await requestForegroundLocation();
      if (res === "granted") {
        router.push("/(onboarding)/background");
      }
    } finally {
      setRequesting(false);
    }
  }

  function handleOpenSettings() {
    openedSettingsRef.current = true;
    void openAppSettings();
  }

  function handleAdvance() {
    router.push("/(onboarding)/background");
  }

  let body = t("onboarding.location.body");
  let hint: string | undefined = t("onboarding.location.hint");
  let warning: string | undefined;

  let primary: StepAction;
  let secondary: StepAction | undefined;

  if (isPreciseMissing) {
    warning = t("onboarding.precise.warning");
    primary = {
      label: t("onboarding.precise.openSettings"),
      onPress: handleOpenSettings,
    };
    secondary = {
      label: t("onboarding.precise.continueAnyway"),
      onPress: handleAdvance,
    };
  } else if (isGranted) {
    primary = {
      label: t("common.continue"),
      onPress: handleAdvance,
    };
  } else if (isBlocked) {
    body = t("onboarding.location.blockedBody");
    hint = undefined;
    warning = t("onboarding.location.continueWithoutWarning");
    primary = {
      label: t("onboarding.location.openSettings"),
      onPress: handleOpenSettings,
    };
    secondary = {
      label: t("onboarding.location.continueWithout"),
      onPress: handleAdvance,
    };
  } else {
    primary = {
      label: t("onboarding.location.primary"),
      onPress: handleRequest,
      loading: requesting,
    };
  }

  return (
    <PermissionStepScreen
      step={1}
      total={6}
      icon="crosshairs-gps"
      title={t("onboarding.location.title")}
      body={body}
      hint={hint}
      warning={warning}
      status={isGranted && precise ? "granted" : "pending"}
      primary={primary}
      secondary={secondary}
    />
  );
}
