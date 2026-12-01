/** Decode a JWT's `exp` (seconds) without verifying. The server verifies; this only drives "log in again soon" hints. */
export function jwtExpiryMs(token: string): number | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(globalThis.atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

export const isExpired = (token: string, now = Date.now()) => {
  const exp = jwtExpiryMs(token);
  return exp === null || exp <= now;
};
