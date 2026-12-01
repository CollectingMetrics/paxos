/**
 * Guardian message texts. Plain text: no parse mode, so names with
 * special characters can't break formatting. Also used as the phone-side SMS fallback wording.
 */

const fmtCoord = (n: number) => n.toFixed(5);

/** How old a fix is, in words. null `at` = time unknown. */
export function fixAge(at: Date | null | undefined, now = new Date()): string {
  if (!at) return "time unknown";
  const sec = Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min ago` : `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 day ago" : `${d} days ago`;
}

export interface AlertFix {
  lat: number;
  lng: number;
  accuracy?: number | null;
  /** When the fix was taken; null = unknown (old client without `fixAt`). */
  at: Date | null;
}

export function sosAlert(
  name: string,
  link: string | null,
  fix: AlertFix | null,
  battery: number | null | undefined,
  phone: string,
  now = new Date(),
): string {
  const lines = [`🚨 SOS — ${name} needs help!`];
  lines.push(link ? `📍 Live location: ${link}` : "📍 Live location link unavailable");
  const bat = battery != null ? ` · 🔋 ${Math.round(battery)}%` : "";
  if (fix) {
    let seen = `Last seen ${fmtCoord(fix.lat)}, ${fmtCoord(fix.lng)}`;
    if (fix.accuracy != null) seen += ` (±${Math.round(fix.accuracy)} m)`;
    seen += ` · ${fixAge(fix.at, now)}`;
    lines.push(seen + bat);
    lines.push(`🗺️ Google Maps: https://www.google.com/maps/search/?api=1&query=${fix.lat.toFixed(6)},${fix.lng.toFixed(6)}`);
  } else {
    lines.push(`Location pending — the live link updates as soon as it arrives${bat}`);
  }
  lines.push(`Call her: ${phone} · Emergency: 112`);
  return lines.join("\n");
}

export const sosAck = (name: string) => `👮 Responder acknowledged ${name}'s SOS`;

export const sosEnRoute = (_name?: string) => `🚓 Help is on the way`;

export const sosResolved = (name: string, outcome: string) => `✅ ${name}'s SOS resolved: ${outcome}`;

/** Sent once when nobody has acknowledged the SOS for 2 minutes (escalation, P6. */
export const sosEscalated = (alert: string) => `⚠️ No responder has acknowledged yet — please check on her or call 112.\n\n${alert}`;

/** SOS pressed again while an old incident was still open. */
export const sosRetriggered = (alert: string) => `🔁 SOS pressed AGAIN — this may be a new emergency.\n\n${alert}`;
