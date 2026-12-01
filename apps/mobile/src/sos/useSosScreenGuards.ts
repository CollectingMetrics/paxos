// SOS screen shell behaviour: screen kept awake and hardware Back blocked while an SOS is open.
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect } from "react";
import { BackHandler } from "react-native";

const KEEP_AWAKE_TAG = "safetrack-sos";

export function useSosScreenGuards(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [open]);

  useFocusEffect(
    useCallback(() => {
      if (!open) return undefined;
      // true = handled: Back never dismisses the countdown / active SOS.
      const sub = BackHandler.addEventListener("hardwareBackPress", () => true);
      return () => sub.remove();
    }, [open]),
  );
}
