// Which ongoing notification to show, derived from state.
//
// One notification id, one decision function, called after anything that changes the inputs (SOS phase, tracking
// mode, share, session). Callers never pick a variant themselves, so the tracking mode can no longer claim
// "SOS active" during the cancel window, and an ended session can no longer leave an SOS shortcut on the
// lock screen.
//
// | State | Variant | Channel | Actions |
// |-----------------------------------------|----------------|---------|----------------|
// | SOS QUEUED / PENDING (cancel window) | sosSending | sos | Cancel |
// | SOS ACTIVE / ACKNOWLEDGED / EN_ROUTE | sosActive | sos | Open |
// | SOS CANCEL_QUEUED | sosCancelling | sos | none |
// | signed in + live share | sharing | protect | SOS, Open |
// | signed in + onboarding done | ready | protect | SOS, Open |
// | anything else (signed out, onboarding) | none | (dismissed) |
//
// An open SOS always wins, also while a 401 sign-out is deferred. ACTIVE+ are server statuses: the
// reducer only reaches them with a server ack (machine.ts), so "SOS active" is never claimed locally.
// Re-posting the same variant is skipped (a re-post on the MAX `sos` channel would buzz again). If the user
// swipes "ready" away (Android 14+ allows it), it comes back on the next state change or cold start
// (`{ force: true }` from bootstrap): decided, see audit resolution.
import { formatTime } from "../i18n/format";
import { log } from "../lib/log";
import { isSosOpen, useIncident, type LocalIncident } from "../store/incident";
import { useSession } from "../store/session";
import { useTracking, type ShareInfo } from "../store/tracking";
import { isOnboardingDone } from "../db/onboarding";
import {
  dismissProtectNotification,
  showProtectNotification,
  showSharingNotification,
  showSosActiveNotification,
  showSosCancellingNotification,
  showSosCountdownNotification,
} from "./protect";

export type OngoingVariant = "none" | "ready" | "sharing" | "sosSending" | "sosActive" | "sosCancelling";

export interface OngoingInputs {
  incident: LocalIncident | null;
  share: ShareInfo | null;
  signedIn: boolean;
  onboardingDone: boolean;
  now: number;
}

/** Pure: the variant for a state. */
export function ongoingVariant(s: OngoingInputs): OngoingVariant {
  const c = s.incident;
  if (isSosOpen(c)) {
    if (c.phase === "CANCEL_QUEUED") return "sosCancelling";
    if (c.phase === "QUEUED" || c.phase === "PENDING") return "sosSending";
    return "sosActive";
  }
  if (!s.signedIn) return "none";
  if (s.share && Date.parse(s.share.expiresAt) > s.now) return "sharing";
  return s.onboardingDone ? "ready" : "none";
}

let lastKey: string | null = null;
let chain: Promise<void> = Promise.resolve();

async function apply(force: boolean): Promise<void> {
  const incident = useIncident.getState().current;
  const share = useTracking.getState().share;
  const signedIn = useSession.getState().status === "signedIn";
  // Only read kv when it can change the answer.
  const onboardingDone = !isSosOpen(incident) && signedIn ? await isOnboardingDone() : false;
  const variant = ongoingVariant({ incident, share, signedIn, onboardingDone, now: Date.now() });
  const key = variant === "sharing" && share ? `sharing:${share.expiresAt}` : variant;
  if (!force && key === lastKey) return;
  switch (variant) {
    case "sosSending":
      await showSosCountdownNotification();
      break;
    case "sosActive":
      await showSosActiveNotification();
      break;
    case "sosCancelling":
      await showSosCancellingNotification();
      break;
    case "sharing":
      await showSharingNotification(formatTime(share!.expiresAt));
      break;
    case "ready":
      await showProtectNotification();
      break;
    case "none":
      await dismissProtectNotification();
      break;
  }
  lastKey = key;
}

/**
 * Show the ongoing notification that matches the current state. Serialised (the last call wins with the newest
 * state), never throws. `force` re-posts even when the variant did not change (cold start).
 */
export function syncOngoingNotification(opts: { force?: boolean } = {}): Promise<void> {
  const run = () =>
    apply(!!opts.force).catch((e) => {
      log.warn("notifications: ongoing sync failed", e);
    });
  chain = chain.then(run, run);
  return chain;
}

/** Test seam only. */
export function __resetOngoingForTests(): void {
  lastKey = null;
  chain = Promise.resolve();
}
