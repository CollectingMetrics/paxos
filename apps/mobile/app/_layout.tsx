// Root stack + global providers. Follows the system light/dark theme.
// Fonts (Beacon): Bricolage Grotesque + Instrument Sans via useFonts. The splash is held until they load or 2 s pass,
// then the app renders with whatever is ready (system face as fallback). SOS never depends on fonts: the trigger,
// engine and notification actions run outside this tree, and an already-open SOS skips the wait entirely.
import { BricolageGrotesque_600SemiBold, BricolageGrotesque_700Bold } from "@expo-google-fonts/bricolage-grotesque";
import {
  InstrumentSans_400Regular,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
} from "@expo-google-fonts/instrument-sans";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { isSosOpen, useIncident } from "../src/store/incident";
import { FONT, markFontsReady, useTheme } from "../src/theme";
import { ToastProvider } from "../src/ui";
import { useNotificationRouting } from "../src/ui/useNotificationRouting";

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const FONT_SOURCES = {
  [FONT.display700]: BricolageGrotesque_700Bold,
  [FONT.display600]: BricolageGrotesque_600SemiBold,
  [FONT.ui400]: InstrumentSans_400Regular,
  [FONT.ui500]: InstrumentSans_500Medium,
  [FONT.ui600]: InstrumentSans_600SemiBold,
};

const FONT_TIMEOUT_MS = 2000;

export default function RootLayout() {
  const th = useTheme();
  const [loaded, error] = useFonts(FONT_SOURCES);
  const [timedOut, setTimedOut] = useState(false);
  const sosOpen = useIncident((s) => isSosOpen(s.current));

  if (loaded) markFontsReady();
  const ready = loaded || !!error || timedOut || sosOpen;

  useEffect(() => {
    const id = setTimeout(() => setTimedOut(true), FONT_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, []);

  // Warm taps on SOS notifications open /sos, once the navigator below is mounted.
  useNotificationRouting(ready);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  if (!ready) return <View style={{ flex: 1, backgroundColor: th.c.bg }} />;

  return (
    <ToastProvider>
      <StatusBar style={th.statusBar} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: th.c.bg },
          // Android users expect a horizontal slide, not a web-style fade.
          animation: "slide_from_right",
        }}
      >
        <Stack.Screen name="index" options={{ animation: "none" }} />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(onboarding)" />
        <Stack.Screen name="(app)" />
      </Stack>
    </ToastProvider>
  );
}
