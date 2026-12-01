// Locale-aware formatting for user-facing values. Times follow the device locale (12/24 h per system).
import { t } from "./strings.en";

const toDate = (d: Date | number | string) => (d instanceof Date ? d : new Date(d));

let timeFmt: Intl.DateTimeFormat | null = null;
let timeSecFmt: Intl.DateTimeFormat | null = null;

/** "22:30" / "10:30 pm" */
export function formatTime(d: Date | number | string): string {
  try {
    timeFmt ??= new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    return timeFmt.format(toDate(d));
  } catch {
    const x = toDate(d);
    return `${String(x.getHours()).padStart(2, "0")}:${String(x.getMinutes()).padStart(2, "0")}`;
  }
}

/** "22:30:05" */
export function formatTimeSeconds(d: Date | number | string): string {
  try {
    timeSecFmt ??= new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
    return timeSecFmt.format(toDate(d));
  } catch {
    return toDate(d).toTimeString().slice(0, 8);
  }
}

/** "8 s ago" · "3 min ago" · "2 h ago" from a past timestamp. */
export function formatAgo(at: Date | number | string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - toDate(at).getTime()) / 1000));
  if (s < 60) return t("time.secondsAgo", { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t("time.minutesAgo", { n: m });
  return t("time.hoursAgo", { n: Math.floor(m / 60) });
}

/** Elapsed duration: "45 s" · "12 min" · "1 h 5 min". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return t("time.elapsedSeconds", { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t("time.elapsedMinutes", { n: m });
  return t("time.elapsedHours", { h: Math.floor(m / 60), m: m % 60 });
}

/**
 * "+91 98•••• 4321" (10-digit Indian number, with or without +91). Other formats are returned unchanged.
 * Uses non-breaking spaces so a number never wraps mid-way.
 */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (local.length !== 10) return phone;
  return `+91\u00A0${local.slice(0, 2)}••••\u00A0${local.slice(6)}`;
}

/** First word of a full name. */
export function firstName(name: string | null | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] ?? "";
}

/** Up to two initials for avatars. */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  const s = (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "");
  return s.toUpperCase();
}

/** Running clock for elapsed time: "0:42" · "12:05" · "1:02:03" (SOS header timer). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Part of the day for the Home greeting: 05–12 morning, 12–17 afternoon, 17–22 evening, otherwise night. */
export function dayPart(d: Date = new Date()): "morning" | "afternoon" | "evening" | "night" {
  const h = d.getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  if (h >= 17 && h < 22) return "evening";
  return "night";
}
