import type { Request, Response } from "express";
import { CLIENT_HEADER, SESSION_COOKIE, WEB_CLIENT } from "../contracts.js";
import { isProd } from "../env.js";
import { JWT_TTL_MS } from "./tokens.js";

export { SESSION_COOKIE, WEB_CLIENT };

/**
 * The web dashboard's session lives in an HttpOnly cookie that page scripts can never read.
 * The mobile app keeps using `Authorization: Bearer` (unchanged).
 */
const cookieOptions = () => ({
  httpOnly: true,
  secure: isProd, // localhost dev is plain http
  sameSite: "strict" as const,
  path: "/",
});

export const isWebClient = (req: Request) => req.get(CLIENT_HEADER)?.toLowerCase() === WEB_CLIENT;

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: JWT_TTL_MS });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

/** Minimal Cookie header parser for the Socket.io handshake (no Express there). */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    const raw = part.slice(i + 1).trim().replace(/^"(.*)"$/, "$1");
    try {
      return decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  return null;
}

export type TokenSource = "bearer" | "cookie";

/** Bearer header first (mobile, and the web's in-memory fallback), then the st_session cookie. */
export function tokenFrom(req: Request): { token: string; source: TokenSource } | null {
  const header = req.headers.authorization ?? "";
  if (header.startsWith("Bearer ") && header.length > 7) return { token: header.slice(7), source: "bearer" };
  const cookie = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE] ?? readCookie(req.headers.cookie, SESSION_COOKIE);
  return cookie ? { token: cookie, source: "cookie" } : null;
}
