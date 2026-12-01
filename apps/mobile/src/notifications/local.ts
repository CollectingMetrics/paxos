// Local notifications. Immediate delivery (trigger = { channelId }),
// stable identifiers so a newer notification of the same kind replaces the older one in place.
import * as Notifications from "expo-notifications";
import { strings } from "../i18n/strings.en";
import { log } from "../lib/log";
import { ensureChannels, type ChannelId } from "./channels";

export type LocalKind = "sosSent" | "sosClosed" | "ackReceived" | "noInternetSms" | "trackingStopped" | "signedOut" | "shareExpired";

interface KindSpec {
  channel: ChannelId;
  identifier: string;
  title: string;
  body: string;
  /** Used instead of `body` when a {placeholder} in it has no value in `data`. */
  bodyIfMissing?: string;
}

// Copy lives in strings.en.ts `notifications.localCopy`.
// {placeholders} are filled from `data` (e.g. { until: "18:30" }). Missing values are dropped cleanly.
const L = strings.notifications.localCopy;
export const LOCAL_COPY: Record<LocalKind, KindSpec> = {
  // Never claims guardians were alerted: delivery per guardian is shown in the app.
  sosSent: { channel: "sos", identifier: "sos-status", title: L.sosSentTitle, body: L.sosSentBody },
  // EN_ROUTE: caller passes { title, body } from strings.notifications.local.enRoute*.
  ackReceived: { channel: "sos", identifier: "sos-status", title: L.ackTitle, body: L.ackBody },
  // Pass { outcome }; cancelled/safe callers override title/body.
  sosClosed: {
    channel: "sos",
    identifier: "sos-status",
    title: L.sosClosedTitle,
    body: L.sosClosedBody,
    bodyIfMissing: L.sosClosedBodyNoOutcome,
  },
  noInternetSms: { channel: "sos", identifier: "sos-sms", title: L.noInternetSmsTitle, body: L.noInternetSmsBody },
  trackingStopped: {
    channel: "alerts",
    identifier: "tracking-stopped",
    title: L.trackingStoppedTitle,
    body: L.trackingStoppedBody,
  },
  signedOut: { channel: "alerts", identifier: "signed-out", title: L.signedOutTitle, body: L.signedOutBody },
  shareExpired: {
    channel: "alerts",
    identifier: "share-expired",
    title: L.shareExpiredTitle,
    body: L.shareExpiredBody,
    bodyIfMissing: L.shareExpiredBodyNoTime,
  },
};

export function missingVars(template: string, data?: Record<string, string>): boolean {
  return [...template.matchAll(/\{(\w+)\}/g)].some((m) => !data?.[m[1]]);
}

/** Fills {name} placeholders; unknown ones are removed and the result is tidied. */
export function fill(template: string, data?: Record<string, string>): string {
  return template
    .replace(/\{(\w+)\}/g, (_, k: string) => data?.[k] ?? "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,])/g, "$1")
    .trim();
}

/**
 * Presents a local notification now. Never throws (notifications are best-effort; callers are engines
 * that must not fail because the user disabled notifications).
 * `data.title` / `data.body` override the copy (e.g. "Help is on the way" for EN_ROUTE via ackReceived).
 * `data` is also attached to the notification for tap routing (no PII: never put phone numbers or coordinates in it).
 */
export async function notifyLocal(kind: LocalKind, data?: Record<string, string>): Promise<void> {
  const spec = LOCAL_COPY[kind];
  try {
    await ensureChannels();
    const template = data?.body ?? (spec.bodyIfMissing && missingVars(spec.body, data) ? spec.bodyIfMissing : spec.body);
    const body = fill(template, data);
    await Notifications.scheduleNotificationAsync({
      identifier: spec.identifier,
      content: {
        title: fill(data?.title ?? spec.title, data),
        body: body || null,
        data: { ...data, kind, channel: spec.channel },
      },
      trigger: { channelId: spec.channel },
    });
  } catch (e) {
    log.warn(`notifyLocal ${kind} failed`, e);
  }
}
