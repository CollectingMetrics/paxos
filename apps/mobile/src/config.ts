// Single source of runtime constants. Values come (section refs inline)
// and the reconciliation decisions in Change a number here, not in modules.

/** Dev: phone reaches the laptop via `adb reverse tcp:3000 tcp:3000`. Release: Render HTTPS URL. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/$/, "");

export type AppMode = "production" | "testing";
export const APP_MODE: AppMode =
  process.env.EXPO_PUBLIC_APP_MODE === "testing" || process.env.EXPO_PUBLIC_OFFLINE_TEST_MODE === "true"
    ? "testing"
    : "production";

/** When true, mobile app runs in standalone testing mode without connecting to any server backend. */
export const IS_TESTING_BUILD = APP_MODE === "testing";
export const OFFLINE_TEST_MODE = IS_TESTING_BUILD; // backwards-compatible alias

/** Loopback / emulator-host / RFC 1918 hostnames. Parsed from the URL host, never substring-matched. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1") return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([a, b, Number(m[3]), Number(m[4])].some((n) => n > 255)) return false;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * A release build talks HTTPS only (the release manifest forbids cleartext anyway).
 * Debug builds may use http:// to a private host (adb reverse → localhost, emulator → 10.0.2.2).
 * Returns the reason the URL is refused, or null when it is acceptable.
 */
export function apiUrlProblem(url: string, isDev: boolean): string | null {
  // Parsed by hand: RN's URL polyfill has historically not implemented `hostname`.
  const m = /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/?#]*@)?(\[[^\]/?#]*\]|[^:/?#]*)(?::\d*)?(?:[/?#].*)?$/i.exec(url.trim());
  if (!m || !m[2]) return "API_URL is not a valid URL";
  const protocol = m[1]!.toLowerCase();
  if (protocol === "https") return null;
  if (protocol !== "http") return `unsupported protocol ${protocol}:`;
  const allowHttp = isDev || process.env.EXPO_PUBLIC_ALLOW_LOCAL_HTTP === "true" || OFFLINE_TEST_MODE;
  if (!allowHttp) return "release builds require an https:// API_URL";
  return isPrivateHost(m[2]) ? null : "http:// is only allowed to localhost or a private address";
}

{
  const problem = apiUrlProblem(API_URL, __DEV__);
  if (problem && !__DEV__) throw new Error(`Invalid API_URL (${problem})`);
  // eslint-disable-next-line no-console
  if (problem) console.warn(`[safetrack] API_URL: ${problem}`);
}

export const APP_VERSION = "1.0.0";
export const CLIENT_HEADER = `safetrack-android/${APP_VERSION}`;

/** Per-call timeouts in ms. */
export const TIMEOUT = {
  auth: 20_000,
  read: 10_000,
  write: 10_000,
  locations: 15_000,
  sos: 5_000,
  serverPing: 5_000,
} as const;

/** GET auto-retry delays in ms (network / 5xx only). */
export const READ_RETRY_DELAYS = [1_000, 3_000] as const;

/** SOS timings. */
export const SOS = {
  holdMs: 1_500,
  graceMs: 5_000, // local estimate until the server's graceUntil arrives
  smsFallbackAfterMs: 5_000, // Immediately if offline, else after 5 s without a server ack
  retryScheduleMs: [0, 1_000, 2_000, 3_000, 5_000, 8_000, 13_000] as const, // then every 10 s
  retryEveryMsAfterSchedule: 10_000,
  retryJitter: 0.1,
  /** A fix older than this is never sent as the SOS location (it is labelled with its age in the SMS instead). */
  maxFixAgeMs: 120_000,
  /** Background `getLastKnownPositionAsync` race; the SOS row is already queued and sent before this starts. */
  fixRaceMs: 300,
  /** Battery read before the SOS row is queued; never longer than this. */
  batteryRaceMs: 80,
  /** Read-only status poll on the SOS screen, only while the socket is not connected. */
  pollWhenSocketOffMs: 10_000,
} as const;

/** Session renewal (contract, decision). */
export const SESSION = {
  /** Refresh on boot/foreground once the token has less than this left (7-day tokens → at most ~2×/day). */
  refreshWhenRemainingMs: 6.5 * 24 * 60 * 60 * 1_000,
  /** Never hit /auth/refresh more often than this, whatever the token says. */
  minRefreshIntervalMs: 60_000,
} as const;

/**
 * Background tracking modes. Mapped to expo-location options in tracking/modes.ts.
 * While moving, the guardian page must update at least every 15 s in either mode.
 */
export const TRACKING = {
  sharing: {
    timeIntervalMs: 15_000,
    distanceIntervalM: 10,
    /** No fix for this long (standing still filters updates out) → the heartbeat asks for one. */
    heartbeatMs: 30_000,
  },
  sos: {
    timeIntervalMs: 3_000,
    distanceIntervalM: 5,
    /** watchdog: force a fix at least this often while in SOS, even standing still. */
    heartbeatMs: 15_000,
    /** Highest accuracy for the first minutes of an SOS, then High (≈ ⅓ of the drain). */
    highestAccuracyForMs: 2 * 60_000,
  },
  /** How often the heartbeat checks the age of the last fix. */
  heartbeatTickMs: 5_000,
  /** Single forced fix: give up after this long (the next tick tries again). */
  forcedFixTimeoutMs: 10_000,
} as const;

/** Offline outbox. */
export const OUTBOX = {
  pointsPerBatch: 50,
  maxPoints: 5_000,
  pointTtlMs: 48 * 60 * 60 * 1_000,
  backoffBaseMs: 1_000,
  backoffCapMs: 60_000,
  backoffCapSosMs: 10_000,
  backoffJitter: 0.2,
  foregroundFlushEveryMs: 15_000,
  timeBudgetUiMs: 30_000,
  timeBudgetTaskMs: 10_000,
  /** Orphan adoption + TTL sweep run at most this often (not on every 3 s location wake). */
  housekeepingEveryMs: 60_000,
} as const;

/** Health diagnostics: refresh period while the app is in the foreground; paused in the background. */
export const HEALTH = {
  refreshEveryMs: 60_000,
} as const;
