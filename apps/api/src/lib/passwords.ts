import bcrypt from "bcryptjs";

/** Bcrypt cost for new hashes (existing cost-10 hashes are upgraded on the next successful login). */
export const BCRYPT_COST = 12;

/**
 * A real hash at the same cost, compared against when the login is unknown, so "no such account" and
 * "wrong password" take the same time. Computed once, lazily (≈ one bcrypt round at boot of the first login).
 */
let dummyHash: Promise<string> | null = null;
export const dummyPasswordHash = () => (dummyHash ??= bcrypt.hash("safetrack-dummy-password-never-valid", BCRYPT_COST));

export const hashPassword = (pw: string) => bcrypt.hash(pw, BCRYPT_COST);

export const needsRehash = (hash: string) => {
  try {
    return bcrypt.getRounds(hash) < BCRYPT_COST;
  } catch {
    return false;
  }
};

/**
 * The most common leaked passwords that pass the 8-character rule (plus app-specific guesses).
 * Compared case-insensitively, also with trailing digits/symbols stripped from the check list's perspective.
 */
const COMMON = new Set(
  [
    "12345678", "123456789", "1234567890", "12345678910", "123123123", "11111111", "00000000", "87654321",
    "password", "password1", "password12", "password123", "password@123", "passw0rd", "p@ssw0rd", "p@ssword",
    "qwerty123", "qwertyuiop", "qwerty12", "1q2w3e4r", "1qaz2wsx", "zaq12wsx", "asdfghjkl", "asdf1234",
    "iloveyou", "iloveyou1", "sunshine", "princess", "football", "baseball", "welcome1", "welcome123",
    "abc12345", "abcd1234", "abcdefgh", "aa123456", "letmein1", "trustno1", "superman", "starwars",
    "computer", "michelle", "jennifer", "whatever", "dragon123", "monkey123", "admin123", "administrator",
    "india123", "india@123", "bharat123", "krishna123", "ganesh123", "sairam123", "omsairam", "jaishriram",
    "safetrack", "safetrack1", "safetrack123", "safetrack@123", "responder", "responder1", "responder@123",
    "changeme", "change-me", "changeme123", "default1", "secret123", "mypassword", "letmein123", "google123",
    "987654321", "9876543210", "147258369", "123qweasd", "qazwsxedc", "q1w2e3r4", "1234qwer", "lovely123",
  ].map((p) => p.toLowerCase()),
);

export function isCommonPassword(pw: string): boolean {
  const p = pw.trim().toLowerCase();
  if (COMMON.has(p)) return true;
  if (/^(.)\1+$/.test(p)) return true; // "aaaaaaaa"
  if (/^\d+$/.test(p) && "01234567890123456789".includes(p)) return true; // straight digit runs
  return false;
}
