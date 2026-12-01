import type { NextFunction, Request, Response } from "express";
import { AppError, forbidden, unauthorized } from "../lib/errors.js";
import { isWebClient, type TokenSource, tokenFrom } from "../lib/cookies.js";
import { authenticate } from "../lib/session.js";
import type { AuthUser, Role } from "../lib/tokens.js";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser & { tokenVersion?: number };
      /** How this request authenticated. */
      authSource?: TokenSource;
    }
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * 401 with code TOKEN_EXPIRED | TOKEN_REVOKED | UNAUTHORIZED. Role and tokenVersion are re-read from the DB
 * on every request, so a revoked token or a demoted responder loses access immediately.
 * Accepts `Authorization: Bearer` or the `st_session` cookie. CSRF: a cookie-authenticated mutating request
 * must carry `X-SafeTrack-Client: web` (a cross-site form can't set it; SameSite=Strict already blocks most).
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const found = tokenFrom(req);
  const result = await authenticate(found?.token);
  if (!result.ok) throw unauthorized(undefined, result.code);
  if (found?.source === "cookie" && !SAFE_METHODS.has(req.method) && !isWebClient(req)) {
    throw new AppError(403, "CSRF_REJECTED", "Missing X-SafeTrack-Client header");
  }
  req.user = result.user;
  req.authSource = found?.source;
  next();
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  };

/** For handlers that run after requireAuth. */
export function currentUser(req: Request): AuthUser & { tokenVersion?: number } {
  if (!req.user) throw unauthorized();
  return req.user;
}
