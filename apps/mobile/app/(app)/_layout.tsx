// (app) stack. SOS screens are full-screen modals: instant (no animation), no swipe-dismiss.
// Guard: signed out → boot router (never during an open SOS). Hardware Back is blocked inside the SOS screens themselves while an SOS is open (useSosScreenGuards).
import { Redirect, Stack } from "expo-router";
import { isSosOpen, useIncident } from "../../src/store/incident";
import { useSession } from "../../src/store/session";
import { themes, useTheme } from "../../src/theme";

const SOS_SCREEN = {
  presentation: "fullScreenModal",
  animation: "none",
  gestureEnabled: false,
  // The SOS place is always the deep red surface, whatever the system theme.
  contentStyle: { backgroundColor: themes.sos.c.bg },
} as const;

export default function AppLayout() {
  const th = useTheme();
  const status = useSession((s) => s.status);
  const sosOpen = useIncident((s) => isSosOpen(s.current));
  // Signed-out deep links into the app go through the boot router. An open SOS is never interrupted.
  if (status === "signedOut" && !sosOpen) return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "slide_from_right",
        contentStyle: { backgroundColor: th.c.bg },
      }}
    >
      <Stack.Screen name="sos/index" options={SOS_SCREEN} />
      <Stack.Screen name="sos/offline" options={SOS_SCREEN} />
      <Stack.Screen name="sos/resolved" options={{ animation: "none", gestureEnabled: false }} />
      <Stack.Screen name="guardians/new" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
    </Stack>
  );
}
