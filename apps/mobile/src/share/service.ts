// Share live location service.
import { createShare } from "../api/shares";
import type { CreateShareResult } from "../api/types";
import { IS_TESTING_BUILD } from "../config";
import { kv } from "../db/kv";
import { t } from "../i18n";
import { log } from "../lib/log";
import { notifyLocal } from "../notifications/local";
import { syncOngoingNotification } from "../notifications/ongoing";
import { enqueueShareEnd, flush } from "../outbox";
import { isSosOpen, useIncident } from "../store/incident";
import { useTracking, type ShareInfo } from "../store/tracking";
import { standaloneAdapter } from "../testing/standaloneAdapter";
import { ensureMode } from "../tracking/engine";

/**
 * Mode changes go through `ensureMode` (serialised with the SOS engine's calls, so a share stop can never
 * overwrite a queued SOS start), and "is an SOS open" is the phase check every other module uses.
 */
const sosOpen = () => isSosOpen(useIncident.getState().current);

let expiryTimer: ReturnType<typeof setTimeout> | null = null;

export function clearExpiryTimer(): void {
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

function armExpiryTimer(expiresAt: string): void {
  clearExpiryTimer();
  const msRemaining = new Date(expiresAt).getTime() - Date.now();
  if (msRemaining <= 0) {
    void checkShareExpiry();
    return;
  }
  expiryTimer = setTimeout(() => {
    void checkShareExpiry();
  }, Math.min(msRemaining, 2147483647));
}

/** Check if current share is expired. If expired, clean up kv, tracking store, stop FGS and post notification. */
export async function checkShareExpiry(): Promise<boolean> {
  const share = (await kv.get<ShareInfo>("share.current")) ?? useTracking.getState().share;
  if (!share) return false;

  const expiresTime = new Date(share.expiresAt).getTime();
  if (Date.now() >= expiresTime) {
    log.info(`share: expired at ${share.expiresAt}, stopping tracking`);
    clearExpiryTimer();
    await kv.del("share.current");
    useTracking.getState().setShare(null);

    if (!sosOpen()) await ensureMode("OFF");
    void syncOngoingNotification();

    void notifyLocal("shareExpired", {
      until: formatEndsAt(share.expiresAt),
    });
    return true;
  }
  return false;
}

/** Start sharing live location for given minutes (default 120). Enforces FGS SHARING mode. */
export async function startShare(minutes: number = 120): Promise<CreateShareResult> {
  log.info(`share: starting share for ${minutes} minutes`);
  const res = IS_TESTING_BUILD ? standaloneAdapter.createMockShare(minutes) : await createShare(minutes);
  const shareInfo: ShareInfo = {
    id: res.id,
    url: res.url,
    expiresAt: res.expiresAt,
  };

  await kv.set("share.current", shareInfo);
  useTracking.getState().setShare(shareInfo);
  // During an SOS the tracking stays in SOS mode; the SOS engine returns to SHARING when it ends (modeAfterSos).
  if (!sosOpen()) await ensureMode("SHARING");
  void syncOngoingNotification();
  armExpiryTimer(res.expiresAt);

  return res;
}

/** Stop current live location share. Enqueues share_end outbox row and returns FGS to OFF (unless SOS). */
export async function stopShare(): Promise<void> {
  const share = useTracking.getState().share ?? (await kv.get<ShareInfo>("share.current"));
  clearExpiryTimer();

  await kv.del("share.current");
  useTracking.getState().setShare(null);

  if (share?.id) {
    try {
      await enqueueShareEnd(share.id);
      void flush();
    } catch (e) {
      log.warn("share: failed to enqueue share_end outbox row", e);
    }
  }

  if (!sosOpen()) await ensureMode("OFF");
  void syncOngoingNotification();
}

/** Restore active share on app launch/foreground; verifies expiry and rearms timer. */
export async function restoreShare(): Promise<ShareInfo | null> {
  const expired = await checkShareExpiry();
  if (expired) return null;

  const share = (await kv.get<ShareInfo>("share.current")) ?? useTracking.getState().share;
  if (share) {
    useTracking.getState().setShare(share);
    armExpiryTimer(share.expiresAt);
    return share;
  }
  return null;
}

export function formatEndsAt(expiresAt: string | number): string {
  const d = new Date(expiresAt);
  const hours = d.getHours().toString().padStart(2, "0");
  const mins = d.getMinutes().toString().padStart(2, "0");
  return `${hours}:${mins}`;
}

export function formatMinutesLeft(expiresAt: string | number): number {
  const ms = new Date(expiresAt).getTime() - Date.now();
  return Math.max(0, Math.round(ms / 60000));
}

export function getShareMessage(url: string, expiresAt: string): string {
  const time = formatEndsAt(expiresAt);
  return t("share.message", { time, url });
}
