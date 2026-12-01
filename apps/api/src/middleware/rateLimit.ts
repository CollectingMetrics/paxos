import type { Request, RequestHandler } from "express";
import { ipKeyGenerator, rateLimit, type Options } from "express-rate-limit";
import { env } from "../env.js";
import { tokenFrom } from "../lib/cookies.js";
import { verifyJwt } from "../lib/tokens.js";

/**
 * Rate limits. All counters live in memory, which is correct for the single instance this app runs as
 * (render.yaml pins numInstances: 1). Running more instances needs a shared store such as Redis.
 */
const common = { standardHeaders: "draft-8" as const, legacyHeaders: false };
const message = { error: { code: "RATE_LIMITED", message: "Too many requests, slow down" } };
const byIp = (req: Request) => ipKeyGenerator(req.ip ?? "0.0.0.0");
const byUser = (req: Request) => req.user?.id ?? byIp(req);
/** Dev only: the perf bench and local QA fire hundreds of writes a minute from one account. Prod/test are strict. */
const scale = env.NODE_ENV === "development" ? 10 : 1;

const LIMITER = Symbol("safetrack.rateLimiter");
const limiter = (options: Partial<Options>): RequestHandler => {
  const handler = rateLimit({ ...common, windowMs: 60_000, message, ...options });
  return Object.assign(handler, { [LIMITER]: true });
};
/** True for handlers built here. Lets a test check that every write route carries a limit. */
export const isRateLimiter = (fn: unknown) => typeof fn === "function" && LIMITER in fn;

/**
 * SOS create and cancel never hit the global ceiling: an emergency must not fail because the same phone
 * (or a neighbour on the same carrier IP) was busy. They have their own per-user limits below.
 */
const SOS_PATH = /^\/incidents(\/[0-9a-f-]{36}\/cancel)?\/?$/i;
const exemptFromGlobal = (req: Request) => req.path === "/health" || (req.method === "POST" && SOS_PATH.test(req.path));

/**
 * Ceiling for every /api request. Signed-in users are counted per user, everyone else per IP: mobile carriers
 * put many phones behind one IP, and those users must not block each other. Only a token whose signature and
 * expiry check out counts as signed in (an HMAC check, no database), so a forged or expired token can't buy a
 * fresh bucket: it falls back to the IP.
 */
export const makeApiLimiter = (limit: number) =>
  limiter({
    limit,
    skip: exemptFromGlobal,
    keyGenerator: async (req) => {
      const found = tokenFrom(req);
      const verified = found ? await verifyJwt(found.token) : null;
      return verified?.ok ? `u:${verified.user.id}` : `ip:${byIp(req)}`;
    },
  });
export const apiLimiter = makeApiLimiter(env.NODE_ENV === "test" ? 100_000 : 300 * scale);

export const authLimiter = limiter({ limit: 10 });
/** Email logins are the responder dashboard (the high-value account): a stricter per-IP budget on top. */
export const responderLoginLimiter = limiter({
  limit: 5,
  skip: (req) => !String((req.body as { login?: unknown } | undefined)?.login ?? "").includes("@"),
});
export const logoutLimiter = limiter({ limit: 30 });
export const publicTrackLimiter = limiter({ limit: 60 });
export const sosLimiter = limiter({ limit: 10, keyGenerator: byUser });
/** Generous: "I'm safe" must work, and the phone's outbox retries a cancel until it lands. */
export const sosCancelLimiter = limiter({ limit: 30, keyGenerator: byUser });
/** Per user (runs after requireAuth), separate from the login/register budget. */
export const refreshLimiter = limiter({ limit: 20, keyGenerator: byUser });

/** Per-user write budgets (run after requireAuth). */
const perUser = (limit: number) => limiter({ limit: limit * scale, keyGenerator: byUser });
export const locationsLimiter = perUser(120);
export const sharesLimiter = perUser(10);
export const shareEndLimiter = perUser(30);
export const guardianTestLimiter = perUser(3);
export const guardianWriteLimiter = perUser(20);
export const accountLimiter = perUser(5);
/** Responder actions (ack, en route, resolve, notes). A busy control room stays well under this. */
export const responderWriteLimiter = perUser(120);
/** Each resend messages a guardian on Telegram, so it gets a tight budget. */
export const resendLimiter = perUser(10);
