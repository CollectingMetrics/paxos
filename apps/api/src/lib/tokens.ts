import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { errors as joseErrors, jwtVerify, SignJWT } from "jose";
import type { AuthErrorCode } from "../contracts.js";
import { env } from "../env.js";

export type Role = "USER" | "RESPONDER";
export interface AuthUser {
  id: string;
  role: Role;
  name: string;
}

const secret = new TextEncoder().encode(env.JWT_SECRET);
export const JWT_TTL = "7d";
export const JWT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** `tv` = User.tokenVersion at issue time. Bumping tokenVersion revokes every token issued before. */
export async function signJwt(user: AuthUser & { tokenVersion?: number }): Promise<string> {
  return new SignJWT({ role: user.role, name: user.name, tv: user.tokenVersion ?? 0 })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(JWT_TTL)
    .sign(secret);
}

/** `exp` = expiry in epoch seconds (sockets are disconnected at this instant). */
export type VerifiedJwt = { ok: true; user: AuthUser; tv: number; exp: number } | { ok: false; code: AuthErrorCode };

/** Signature + expiry only (no DB). Use `authenticate` (lib/session.ts) for the full check. */
export async function verifyJwt(token: string): Promise<VerifiedJwt> {
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (!payload.sub || (payload.role !== "USER" && payload.role !== "RESPONDER")) return { ok: false, code: "UNAUTHORIZED" };
    // Tokens issued before carry no `tv`: treat them as version 0 so nobody is logged out by the deploy.
    const tv = typeof payload.tv === "number" ? payload.tv : 0;
    const exp = typeof payload.exp === "number" ? payload.exp : Math.floor(Date.now() / 1000);
    return { ok: true, user: { id: payload.sub, role: payload.role, name: String(payload.name ?? "") }, tv, exp };
  } catch (err) {
    return { ok: false, code: err instanceof joseErrors.JWTExpired ? "TOKEN_EXPIRED" : "UNAUTHORIZED" };
  }
}

/** URL-safe random token (share links, Telegram link tokens). */
export const randomToken = (bytes = 24) => randomBytes(bytes).toString("base64url");

/** Only the hash of a share token is stored, so a DB leak can't be used to track anyone. */
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * Incident share tokens are also stored sealed (AES-256-GCM, key derived from JWT_SECRET) so the
 * live link can be rebuilt for re-sends after a restart. A DB-only leak still can't open them.
 */
const sealKey = createHash("sha256").update(`safetrack:share-token:${env.JWT_SECRET}`).digest();

export function sealToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealKey, iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function openToken(sealed: string): string | null {
  try {
    const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
    if (!iv || !tag || !data) return null;
    const decipher = createDecipheriv("aes-256-gcm", sealKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null; // wrong key (JWT_SECRET rotated) or tampered
  }
}
