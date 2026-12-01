// Boot router.
// Evaluates Gates (SOS) -> (Auth) -> (Onboarding) -> (Home).
// Never call router.replace from an effect here. After an Activity recreation (font scale, density, locale)
// the effect can resolve before the root navigator is mounted. The gate result is state, rendered as <Redirect>.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Redirect, type Href } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { bootstrap } from "../src/bootstrap/bootstrap";
import { isOnboardingDone } from "../src/db/onboarding";
import { restoreSos } from "../src/sos/engine";
import { useIncident } from "../src/store/incident";
import { useSession } from "../src/store/session";
import { useTheme } from "../src/theme";

export default function BootRouter() {
  const th = useTheme();
  const [target, setTarget] = useState<Href | null>(null);

  useEffect(() => {
    let active = true;

    async function evaluateGates(): Promise<Href> {
      try {
        await bootstrap();
        const status = useSession.getState().status;

        // Reconcile SOS state with server if authenticated
        if (status === "signedIn") {
          await restoreSos().catch(() => {});
        }

        const incident = useIncident.getState().current;
        // Active SOS in progress
        if (incident && incident.status !== "RESOLVED" && incident.status !== "CANCELLED") {
          return "/(app)/sos";
        }
        // User not authenticated
        if (status !== "signedIn") {
          return "/(auth)/welcome";
        }
        // Onboarding incomplete
        if (!(await isOnboardingDone())) {
          return "/(onboarding)/location";
        }
        // Home
        return "/(app)/home";
      } catch {
        return "/(auth)/welcome";
      }
    }

    evaluateGates()
      .then(async (href) => {
        if (!active) return;
        await SplashScreen.hideAsync().catch(() => {});
        setTarget(href);
      })
      .catch(async () => {
        if (!active) return;
        await SplashScreen.hideAsync().catch(() => {});
        setTarget("/(auth)/welcome");
      });

    return () => {
      active = false;
    };
  }, []);

  if (target) return <Redirect href={target} />;
  return <View style={{ flex: 1, backgroundColor: th.c.bg }} />;
}
