// Server clock-skew estimate (EWMA), used only to display the SOS countdown against the server's graceUntil.
let skewMs = 0;
let samples = 0;

/** Feed the HTTP `Date` header of a response received at local time `receivedAt`. */
export function recordServerDate(dateHeader: string | null, receivedAt = Date.now()): void {
  if (!dateHeader) return;
  const server = Date.parse(dateHeader);
  if (Number.isNaN(server)) return;
  const sample = server - receivedAt;
  skewMs = samples === 0 ? sample : Math.round(skewMs * 0.7 + sample * 0.3);
  samples += 1;
}

export const getSkewMs = () => skewMs;
/** Best estimate of the server's current time in ms. */
export const serverNow = () => Date.now() + skewMs;
/** A server timestamp (ISO) expressed on the phone's clock, e.g. the countdown's `endsAt`. NaN-safe → null. */
export function serverIsoToLocalMs(iso: string | null | undefined, skew: number = skewMs): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t - skew;
}
/** Test seam only. */
export function __setSkewForTests(ms: number): void {
  skewMs = ms;
  samples = ms === 0 ? 0 : 1;
}
/** Milliseconds until a server timestamp (ISO string), never negative. */
export const msUntilServerTime = (iso: string) => Math.max(0, Date.parse(iso) - serverNow());

/** "12 s ago", "3 min ago", "2 h ago" (English. UI-kit may wrap this for i18n). */
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}
