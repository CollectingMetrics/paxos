// Onboarding Step 3 · Notifications.
import { useState } from "react";
import { useRouter } from "expo-router";
import { t } from "../../src/i18n";
import {
  openNotificationSettings,
  requestNotifications,
} from "../../src/permissions";
import { usePermissions } from "../../src/store/permissions";
import { PermissionStepScreen, type StepAction } from "../../src/ui";

export default function Onboarding3NotificationsScreen() {
  const router = useRouter();
  const notifications = usePermissions((s) => s.notifications);
  const canAskAgain = usePermissions((s) => s.canAskAgain.notifications);
  const [requesting, setRequesting] = useState(false);

  const isGranted = notifications === "granted";
  const isBlocked = notifications === "blocked" || (!isGranted && !canAskAgain);

  function handleAdvance() {
    router.push("/(onboarding)/battery");
  }

  async function handleRequest() {
    setRequesting(true);
    try {
      const res = await requestNotifications();
      if (res === "granted") {
        handleAdvance();
      }
    } finally {
      setRequesting(false);
    }
  }

  let primary: StepAction;
  let secondary: StepAction | undefined;

  if (isGranted) {
    primary = {
      label: t("common.continue"),
      onPress: handleAdvance,
    };
  } else if (isBlocked) {
    primary = {
      label: t("onboarding.notifications.openSettings"),
      onPress: () => void openNotificationSettings(),
    };
    secondary = {
      label: t("onboarding.notifications.skip"),
      onPress: handleAdvance,
    };
  } else {
    primary = {
      label: t("onboarding.notifications.primary"),
      onPress: handleRequest,
      loading: requesting,
    };
    secondary = {
      label: t("onboarding.notifications.skip"),
      onPress: handleAdvance,
    };
  }

  return (
    <PermissionStepScreen
      step={3}
      total={6}
      icon="bell-ring-outline"
      title={t("onboarding.notifications.title")}
      body={t("onboarding.notifications.body")}
      status={isGranted ? "granted" : "pending"}
      primary={primary}
      secondary={secondary}
      onBack={() => router.back()}
    />
  );
}
