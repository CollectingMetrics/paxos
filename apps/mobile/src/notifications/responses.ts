// Notification action handler (lock-screen SOS). Runs headless (TaskManager) when the app is in
// the background or killed, and through the response listener when it is in the foreground.
//
// rules:
// - "SOS" while an SOS is already open does nothing (no second incident, no countdown resurrection).
// - "Cancel" is honoured only inside the cancel window: QUEUED (never confirmed by the server, keeps
// cancel available), or PENDING before graceUntil. After activation an SOS can only be ended in the app with the
// two-step "End your SOS?" confirm; the active notification offers "Open" only.
import * as Notifications from "expo-notifications";
import type { TaskManagerError } from "expo-task-manager";
import { hydrateIncidentFromKv } from "../db/hydrate";
import { log } from "../lib/log";
import { cancelSos, countdownEndsAt, triggerSos } from "../sos/engine";
import { isSosOpen, useIncident, type LocalIncident } from "../store/incident";
import { syncOngoingNotification } from "./ongoing";
import { ACTION_CANCEL, ACTION_SOS } from "./protect";

/** Inside the cancel window. */
export function canCancelFromNotification(c: LocalIncident | null, now: number = Date.now()): boolean {
  if (!isSosOpen(c)) return false;
  if (c.phase === "QUEUED") return true;
  if (c.phase === "PENDING") return !c.serverAcked || now < countdownEndsAt(c);
  return false;
}

/** Headless runtime: the store is empty until hydrated from kv; never trigger/cancel blind. */
async function ensureIncidentLoaded(): Promise<void> {
  if (useIncident.getState().current) return;
  try {
    await hydrateIncidentFromKv();
  } catch (e) {
    log.warn("notification task: incident hydrate failed", e);
  }
}

export async function handleNotificationTask(data: unknown, error: TaskManagerError | null): Promise<void> {
  if (error) {
    log.warn("notification task error", error.message);
    return;
  }

  const payload = data as { actionIdentifier?: string } | null;
  const action = payload?.actionIdentifier;
  if (!action) return;
  log.info(`notification task: action ${action}`);

  if (action === ACTION_SOS) {
    await ensureIncidentLoaded();
    if (isSosOpen(useIncident.getState().current)) {
      log.info("notification: SOS action ignored, an SOS is already open");
    } else {
      await triggerSos({ trigger: "NOTIFICATION_ACTION" });
    }
    await syncOngoingNotification({ force: true });
  } else if (action === ACTION_CANCEL) {
    await ensureIncidentLoaded();
    const c = useIncident.getState().current;
    if (canCancelFromNotification(c)) {
      await cancelSos();
    } else {
      log.info("notification: Cancel ignored outside the cancel window");
    }
    await syncOngoingNotification({ force: true });
  }
  // ACTION_OPEN opens the app (opensAppToForeground); nothing to do here.
}

let responseListenerInstalled = false;

/** Listens for foreground notification actions and delegates to handleNotificationTask. */
export function installNotificationResponseListener(): void {
  if (responseListenerInstalled) return;
  responseListenerInstalled = true;
  try {
    Notifications.addNotificationResponseReceivedListener(async (response) => {
      const action = response.actionIdentifier;
      if (action && action !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
        await handleNotificationTask({ actionIdentifier: action }, null);
      }
    });
  } catch (err) {
    log.warn("failed to install notification response listener", err);
  }
}
