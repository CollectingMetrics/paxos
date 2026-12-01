// SMS fallback. Works fully offline and signed out: guardian numbers come from
// the kv-backed guardians cache, the user's name/number from the session store or the cached SecureStore profile,
// and the location from the last fix (any age, always labelled with its age so nobody mistakes it for "now").
import * as SMS from "expo-sms";
import { getUser } from "../auth/session";
import { kv } from "../db/kv";
import { firstName as firstNameOf, formatAgo, t } from "../i18n";
import { log } from "../lib/log";
import { useGuardians } from "../store/guardians";
import { useIncident } from "../store/incident";
import { useSession } from "../store/session";
import { useTracking, type Fix } from "../store/tracking";

export interface SmsFallbackResult {
  success: boolean;
  reason?: "NOT_AVAILABLE" | "NO_PHONES" | "ERROR";
  recipientCount?: number;
}

export interface SmsContext {
  name: string | null;
  phone: string | null;
  fix: Fix | null;
  battery: number | null;
}

/** The exact SMS text with the fix age. Pure. */
export function buildSmsBody(ctx: SmsContext, now: number = Date.now()): string {
  const firstName = firstNameOf(ctx.name) || t("sosFlow.sms.someone");
  const battery = ctx.battery != null && ctx.battery >= 0 ? t("sosFlow.sms.battery", { n: Math.round(ctx.battery) }) : "";
  const call = ctx.phone ? t("sosFlow.sms.call", { phone: ctx.phone }) : "";
  if (!ctx.fix) return t("sosFlow.sms.bodyNoLocation", { firstName, battery, call });
  return t("sosFlow.sms.body", {
    firstName,
    age: formatAgo(ctx.fix.at, now),
    lat: ctx.fix.lat.toFixed(5),
    lng: ctx.fix.lng.toFixed(5),
    acc: ctx.fix.acc != null ? Math.round(ctx.fix.acc) : "?",
    battery,
    call,
  });
}

/** Guardian numbers from the offline cache. */
export function guardianPhones(): string[] {
  return useGuardians
    .getState()
    .guardians.map((g) => g.phone)
    .filter((p): p is string => Boolean(p && p.trim()));
}

const newer = (a: Fix | null, b: Fix | null) => (!a ? b : !b ? a : b.at > a.at ? b : a);

/** Best context for the SMS: newest known fix, cached profile, battery at trigger. Never throws. */
export async function getSmsContext(): Promise<SmsContext> {
  let fix = useTracking.getState().lastFix;
  try {
    fix = newer(fix, await kv.get<Fix>("fix.last"));
  } catch {
    /* memory fix only */
  }
  let user = useSession.getState().user;
  if (!user) user = await getUser().catch(() => null);
  return {
    name: user?.name ?? null,
    phone: user?.phone ?? null,
    fix: fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lng) ? fix : null,
    battery: useIncident.getState().current?.battery ?? null,
  };
}

/**
 * Opens the native SMS composer to every cached guardian number with the prefilled message.
 * Android can't tell whether the user pressed Send, so this only records "composer opened".
 */
export async function openSmsFallback(): Promise<SmsFallbackResult> {
  try {
    const phones = guardianPhones();
    if (phones.length === 0) {
      log.warn("sms: no guardian phone numbers cached");
      return { success: false, reason: "NO_PHONES" };
    }
    if (!(await SMS.isAvailableAsync())) {
      log.warn("sms: SMS not available on this device");
      return { success: false, reason: "NOT_AVAILABLE" };
    }
    const message = buildSmsBody(await getSmsContext());
    log.info(`sms: launching composer to ${phones.length} guardians`);
    await SMS.sendSMSAsync(phones, message);
    useIncident.getState().patchCurrent({ smsOpened: true });
    return { success: true, recipientCount: phones.length };
  } catch (err) {
    log.error("sms: failed to launch SMS composer", err);
    return { success: false, reason: "ERROR" };
  }
}
