import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db.js";
import { clearSessionCookie, isWebClient, setSessionCookie, tokenFrom } from "../../lib/cookies.js";
import { AppError, conflict, forbidden, unauthorized } from "../../lib/errors.js";
import { lockedFor, recordFailure, recordSuccess } from "../../lib/loginGuard.js";
import { logger } from "../../lib/logger.js";
import { dummyPasswordHash, hashPassword, isCommonPassword, needsRehash } from "../../lib/passwords.js";
import { authenticate } from "../../lib/session.js";
import { signJwt } from "../../lib/tokens.js";
import { currentUser, requireAuth } from "../../middleware/auth.js";
import { accountLimiter, authLimiter, logoutLimiter, refreshLimiter, responderLoginLimiter } from "../../middleware/rateLimit.js";
import { body } from "../../middleware/validate.js";
import { disconnectUserSockets } from "../../realtime/socket.js";
import { emitShareEnded } from "../incidents/realtime.js";
import { OPEN_STATUSES } from "../incidents/stateMachine.js";

// Indian mobile numbers, stored in E.164 (+91XXXXXXXXXX). Accepts "98765 43210", "+91 98765-43210", etc.
const Phone = z
  .string()
  .transform((s) => s.replace(/[\s-]/g, ""))
  .transform((s) => (s.startsWith("+") ? s : `+91${s.replace(/^0/, "")}`))
  .pipe(z.string().regex(/^\+\d{10,15}$/, "Enter a valid phone number"));

const RegisterBody = z.object({
  name: z.string().trim().min(2).max(60),
  phone: Phone,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(100)
    .refine((p) => !isCommonPassword(p), "This password is too common, choose another one"), //
});

const LoginBody = z.object({
  login: z.string().trim().min(3).max(254), // phone number or email
  password: z.string().min(1).max(200),
  /** The web dashboard asks for the HttpOnly session cookie (or sends `X-SafeTrack-Client: web`). */
  web: z.boolean().optional(),
});

type PublicUser = { id: string; name: string; phone: string; email: string | null; role: "USER" | "RESPONDER" };
const toPublic = (u: PublicUser): PublicUser => ({ id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role });

/** Normalized login: the per-account limiter key and the lookup key. */
function normalizeLogin(login: string): { key: string; where: { email: string } | { phone: string } | null } {
  if (login.includes("@")) {
    const email = login.toLowerCase();
    return { key: email, where: { email } };
  }
  const phone = Phone.safeParse(login);
  return phone.success ? { key: phone.data, where: { phone: phone.data } } : { key: login.toLowerCase(), where: null };
}

export const authRouter = Router();

/**
 * The registration path does the same bcrypt work whether or not the phone is taken, so timing doesn't
 * reveal it. The explicit 409 PHONE_TAKEN is kept on purpose: the mobile sign-up needs it to tell a real user
 * "you already have an account, log in". Fully enumeration-proof sign-up needs phone ownership (SMS OTP), which
 * is out of scope (no SMS provider); see the hand-back. The per-IP limiter caps probing.
 */
authRouter.post("/register", authLimiter, async (req, res) => {
  const input = body(req, RegisterBody);
  const [exists, passwordHash] = await Promise.all([
    prisma.user.findUnique({ where: { phone: input.phone }, select: { id: true } }),
    hashPassword(input.password),
  ]);
  if (exists) throw conflict("An account with this phone number already exists", "PHONE_TAKEN");
  try {
    const user = await prisma.user.create({ data: { name: input.name, phone: input.phone, passwordHash } });
    res.status(201).json({ token: await signJwt(user), user: toPublic(user) });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw conflict("An account with this phone number already exists", "PHONE_TAKEN");
    throw err;
  }
});

authRouter.post("/login", authLimiter, responderLoginLimiter, async (req, res) => {
  const { login, password, web } = body(req, LoginBody);
  const { key, where } = normalizeLogin(login);

  // Per (account, IP) budget plus a high per-account ceiling. Same answer for known and
  // unknown logins.
  const ip = req.ip ?? "";
  const wait = lockedFor(key, ip);
  if (wait > 0) {
    res.setHeader("Retry-After", String(wait));
    throw new AppError(429, "RATE_LIMITED", "Too many failed attempts for this account, try again later");
  }

  const user = where ? await prisma.user.findUnique({ where }) : null;
  // Always run one bcrypt compare (a dummy hash for unknown logins), so timing doesn't reveal accounts.
  const ok = await bcrypt.compare(password, user?.passwordHash ?? (await dummyPasswordHash()));
  if (!user || !ok) {
    recordFailure(key, ip);
    throw unauthorized("Wrong phone/email or password");
  }
  recordSuccess(key, ip);
  if (needsRehash(user.passwordHash)) {
    // Upgrade old cost-10 hashes to cost 12 transparently.
    void hashPassword(password)
      .then((h) => prisma.user.update({ where: { id: user.id }, data: { passwordHash: h } }))
      .catch((err) => logger.warn({ err }, "password rehash failed"));
  }

  if (web === true || isWebClient(req)) {
    // The token goes only into the HttpOnly cookie; page scripts never see it. The dashboard is
    // responder-only: a USER account gets no session at all here (the web shows "use the mobile app"), so the
    // web's follow-up logout can't revoke that person's phone session.
    if (user.role === "RESPONDER") setSessionCookie(res, await signJwt(user));
    res.json({ user: toPublic(user) });
    return;
  }
  res.json({ token: await signJwt(user), user: toPublic(user) });
});

/** A still-valid token (signature, expiry, `tv`) → a fresh 7-day token. Expired/revoked → 401 with code. */
authRouter.post("/refresh", requireAuth, refreshLimiter, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: currentUser(req).id } });
  if (!user) throw unauthorized(undefined, "TOKEN_REVOKED");
  const token = await signJwt(user);
  if (req.authSource === "cookie" || isWebClient(req)) {
    // Web clients get a renewed cookie (responders only, as at login) and never see the token.
    if (user.role === "RESPONDER") setSessionCookie(res, token);
    res.json({ user: toPublic(user) });
    return;
  }
  res.json({ token, user: toPublic(user) });
});

/**
 * End the session. Clears the cookie and bumps tokenVersion, which revokes every token issued to
 * this account (web and mobile) and disconnects its sockets. Always 204 (also without a valid session), so a
 * client can call it blindly. A cookie-authenticated call must carry `X-SafeTrack-Client: web` (CSRF).
 */
authRouter.post("/logout", logoutLimiter, async (req, res) => {
  const found = tokenFrom(req);
  clearSessionCookie(res);
  if (found && (found.source === "bearer" || isWebClient(req))) {
    const result = await authenticate(found.token);
    if (result.ok) {
      await prisma.user.update({ where: { id: result.user.id }, data: { tokenVersion: { increment: 1 } } });
      disconnectUserSockets(result.user.id);
    }
  }
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: currentUser(req).id } });
  if (!user) throw unauthorized(undefined, "TOKEN_REVOKED");
  res.json(toPublic(user));
});

/**
 * Delete my account and everything tied to it: incidents (+ events, notifications), guardians, location
 * points and shares (cascade from User). Refused while an SOS is open, so nobody erases an emergency in progress.
 * Responder accounts are managed by the operator, not deleted through the app.
 */
authRouter.delete("/me", requireAuth, accountLimiter, async (req, res) => {
  const me = currentUser(req);
  if (me.role !== "USER") throw forbidden("Responder accounts can't be deleted here");
  const open = await prisma.incident.findFirst({ where: { userId: me.id, status: { in: [...OPEN_STATUSES] } }, select: { id: true } });
  if (open) throw conflict("End your SOS before deleting your account", "SOS_OPEN");

  const shares = await prisma.shareSession.findMany({ where: { userId: me.id, endedAt: null }, select: { id: true } });
  await prisma.$transaction([
    prisma.incident.deleteMany({ where: { userId: me.id } }), // events + notifications cascade
    prisma.user.delete({ where: { id: me.id } }), // guardians, points, shares cascade
  ]);
  shares.forEach((s) => emitShareEnded(s.id));
  disconnectUserSockets(me.id);
  clearSessionCookie(res);
  logger.info("account deleted");
  res.status(204).end();
});
