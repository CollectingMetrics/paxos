/**
 * Brute-force guard for logins, keyed on the normalized login (phone in E.164 or lower-cased
 * email). Unknown logins are counted the same way, so the guard is not an enumeration oracle.
 *
 * Two budgets per 15-minute window:
 * - per (account, client IP): 5 failures for email logins (the responder dashboard), 10 for phone logins.
 * A guesser on one IP locks only itself out of that account, not the real responder elsewhere.
 * - per account, across all IPs: MAX_FAILS_ACCOUNT. Stops distributed guessing (it needs ≥ 5 IPs to reach it).
 * An IP that logged in to this account successfully in the last 30 days is exempt from this global lock, so
 * even a distributed attack can't keep the control room's own machine out.
 *
 * In memory: correct for the single Render instance (render.yaml pins one instance). A second instance
 * would need a shared store (Postgres or Redis).
 */
export const LOGIN_WINDOW_MS = 15 * 60_000;
export const MAX_FAILS_USER = 10;
export const MAX_FAILS_RESPONDER = 5;
export const MAX_FAILS_ACCOUNT = 50;
const TRUSTED_MS = 30 * 24 * 60 * 60_000;

type Entry = { fails: number; resetAt: number };
const entries = new Map<string, Entry>();
/** `${key}|${ip}` → until when this IP is a known-good origin for this account. */
const trusted = new Map<string, number>();

const budgetFor = (key: string) => (key.includes("@") ? MAX_FAILS_RESPONDER : MAX_FAILS_USER);
const pairKey = (key: string, ip: string) => `${key}|${ip}`;
const accountKey = (key: string) => `*|${key}`;

function live(k: string, now: number): Entry | null {
  const e = entries.get(k);
  if (!e) return null;
  if (e.resetAt <= now) {
    entries.delete(k);
    return null;
  }
  return e;
}

function bump(k: string, now: number) {
  const e = live(k, now);
  if (e) e.fails += 1;
  else entries.set(k, { fails: 1, resetAt: now + LOGIN_WINDOW_MS });
}

const isTrusted = (key: string, ip: string, now: number) => (trusted.get(pairKey(key, ip)) ?? 0) > now;

/** Seconds until this login may try again from this IP, or 0 if it is not locked. */
export function lockedFor(key: string, ip = "", now = Date.now()): number {
  const pair = live(pairKey(key, ip), now);
  let until = pair && pair.fails >= budgetFor(key) ? pair.resetAt : 0;
  const acct = live(accountKey(key), now);
  if (acct && acct.fails >= MAX_FAILS_ACCOUNT && !isTrusted(key, ip, now)) until = Math.max(until, acct.resetAt);
  return until > 0 ? Math.ceil((until - now) / 1000) : 0;
}

export function recordFailure(key: string, ip = "", now = Date.now()) {
  bump(pairKey(key, ip), now);
  bump(accountKey(key), now);
  if (entries.size > 50_000) sweep(now);
}

export function recordSuccess(key: string, ip = "", now = Date.now()) {
  entries.delete(pairKey(key, ip));
  trusted.set(pairKey(key, ip), now + TRUSTED_MS);
  if (trusted.size > 50_000) sweep(now);
}

function sweep(now: number) {
  for (const [k, e] of entries) if (e.resetAt <= now) entries.delete(k);
  for (const [k, t] of trusted) if (t <= now) trusted.delete(k);
}

/** Tests only. */
export const resetLoginGuard = () => {
  entries.clear();
  trusted.clear();
};
