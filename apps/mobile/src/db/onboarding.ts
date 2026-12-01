// Onboarding-complete flag in SQLite kv (replaces AsyncStorage "@safetrack/onboarding_done"; removes
// @react-native-async-storage). Never throws: a storage failure reads as "not done" and a failed write is logged.
import { log } from "../lib/log";
import { kv } from "./kv";

export async function isOnboardingDone(): Promise<boolean> {
  try {
    return (await kv.get<boolean>("onboarding.done")) === true;
  } catch (e) {
    log.warn("onboarding flag read failed", e);
    return false;
  }
}

let doneListener: (() => void) | null = null;

/** Bootstrap registers a listener (re-sync the ongoing "SafeTrack is ready" notification). */
export function setOnboardingDoneListener(listener: (() => void) | null): void {
  doneListener = listener;
}

export async function markOnboardingDone(): Promise<void> {
  try {
    await kv.set("onboarding.done", true);
  } catch (e) {
    log.warn("onboarding flag write failed", e);
  }
  try {
    doneListener?.();
  } catch (e) {
    log.warn("onboarding listener failed", e);
  }
}
