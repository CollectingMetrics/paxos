import { z } from "zod";
import type { AuthErrorCode } from "../contracts.js";
import { prisma } from "../db.js";
import { type AuthUser, verifyJwt } from "./tokens.js";

export type AuthResult =
  | { ok: true; user: AuthUser & { tokenVersion: number }; exp: number }
  | { ok: false; code: AuthErrorCode };

const Uuid = z.uuid();

/**
 * Full bearer check used by requireAuth and the socket handshake.
 * Signature/expiry → TOKEN_EXPIRED | UNAUTHORIZED; user gone or `tv` ≠ tokenVersion → TOKEN_REVOKED.
 * Role and name are re-read from the DB (never trusted from an old token).
 */
export async function authenticate(token: string | undefined | null): Promise<AuthResult> {
  if (!token) return { ok: false, code: "UNAUTHORIZED" };
  const verified = await verifyJwt(token);
  if (!verified.ok) return verified;
  if (!Uuid.safeParse(verified.user.id).success) return { ok: false, code: "UNAUTHORIZED" };
  const row = await prisma.user.findUnique({
    where: { id: verified.user.id },
    select: { id: true, role: true, name: true, tokenVersion: true },
  });
  if (!row || row.tokenVersion !== verified.tv) return { ok: false, code: "TOKEN_REVOKED" };
  return { ok: true, user: { id: row.id, role: row.role, name: row.name, tokenVersion: row.tokenVersion }, exp: verified.exp };
}
