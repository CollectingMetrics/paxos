// Presentation helpers for times. Copy voice: relative + absolute, tabular, never shouty.

export const secondsSince = (iso: string | null | undefined, now: number) =>
  iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000)) : 0;

/** Elapsed timer: "0:42", "2:13", "1:04:09". */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** "just now", "8 s ago", "2 min ago", "1 h 5 min ago". */
export function formatAgo(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} min ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** "22:04" (locale clock, 24 h where the locale uses it). */
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** "22:04:07" for the responder timeline. */
export const formatTimeSec = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Full date + time for title/hover. */
export const formatFull = (iso: string) =>
  new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "medium" });

/** APP_BUTTON → "the app", NOTIFICATION_ACTION → "the notification". */
export function triggerText(trigger: string | null | undefined): string {
  if (trigger === "APP_BUTTON") return "the app";
  if (trigger === "NOTIFICATION_ACTION") return "the notification";
  return "the app";
}

export const mapsHref = (lat: number, lng: number) =>
  `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;

