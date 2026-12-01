import { createRequire } from "node:module";
import { pino } from "pino";
import { isProd } from "../env.js";

/**
 * Errors are logged by class + code, never by message, for Prisma/driver errors: their messages echo
 * query arguments (coordinates, phone numbers). Our own errors and plain JS errors keep their message.
 */
export function safeErr(err: unknown) {
  if (!(err instanceof Error)) return { type: typeof err };
  const e = err as Error & { code?: unknown; status?: unknown };
  const type = e.constructor?.name ?? "Error";
  const isDbError = /^Prisma|DriverAdapter|DatabaseError/.test(type) || typeof e.code === "string" && /^(P\d{4}|\d{5})$/.test(e.code);
  return {
    type,
    code: typeof e.code === "string" || typeof e.code === "number" ? e.code : undefined,
    message: isDbError ? undefined : e.message,
    stack: isDbError || isProd ? undefined : e.stack,
  };
}

/** pino-pretty is a devDependency: absent from the `npm ci --omit=dev` image, so fall back to JSON logs. */
const hasPretty = (() => {
  try {
    createRequire(import.meta.url).resolve("pino-pretty");
    return true;
  } catch {
    return false;
  }
})();

// Never log credentials, tokens, chat ids or raw coordinates.
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (isProd ? "info" : "debug"),
  serializers: { err: safeErr, error: safeErr },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.password",
      "*.token",
      "*.shareToken",
      "*.chatId",
      "*.phone",
      "*.lat",
      "*.lng",
      "*.*.lat",
      "*.*.lng",
      "*.*.phone",
    ],
    censor: "[redacted]",
  },
  transport: isProd || !hasPretty ? undefined : { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss" } },
});

/** Token-bearing paths are never written to access logs. */
export const redactUrl = (url: string | undefined) =>
  (url ?? "").replace(/\/api\/public\/track\/[^/?#]+/g, "/api/public/track/[redacted]").replace(/([?&](token|shareToken)=)[^&#]*/gi, "$1[redacted]");
