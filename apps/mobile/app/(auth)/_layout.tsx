// (auth) group guard: a signed-in user who deep-links to welcome / login / register is sent back through the
// boot router. Never while an SOS is open: the SOS screen links here to log in again when the session expired mid-SOS.
import { Redirect, Stack } from "expo-router";
import { isSosOpen, useIncident } from "../../src/store/incident";
import { useSession } from "../../src/store/session";
import { useTheme } from "../../src/theme";

export default function AuthLayout() {
  const th = useTheme();
  const status = useSession((s) => s.status);
  const sosOpen = useIncident((s) => isSosOpen(s.current));
  if (status === "signedIn" && !sosOpen) return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false, animation: "slide_from_right", contentStyle: { backgroundColor: th.c.bg } }} />;
}
