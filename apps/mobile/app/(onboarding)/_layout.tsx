// (onboarding) group guard: only accessible when authenticated.
// An open SOS immediately routes to the SOS screen.
import { Redirect, Stack } from "expo-router";
import { isSosOpen, useIncident } from "../../src/store/incident";
import { useSession } from "../../src/store/session";
import { useTheme } from "../../src/theme";

export default function OnboardingLayout() {
  const th = useTheme();
  const status = useSession((s) => s.status);
  const sosOpen = useIncident((s) => isSosOpen(s.current));

  if (sosOpen) return <Redirect href="/(app)/sos" />;
  if (status === "signedOut") return <Redirect href="/(auth)/welcome" />;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "slide_from_right",
        contentStyle: { backgroundColor: th.c.bg },
      }}
    />
  );
}
