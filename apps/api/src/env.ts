import "dotenv/config";
import { z } from "zod";

/** Publicly known responder passwords that production must refuse. */
const KNOWN_BAD_PASSWORDS = ["responder@123", "change-me", "changeme", "password", "password123", "admin123", "safetrack123"];
const DEV_RESPONDER_PASSWORD = "Responder@123"; // dev-only fallback; refused in production

const GENERATE_SECRET_HINT = `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`;

/** Rough entropy check for JWT_SECRET: long, no placeholder text, enough distinct characters. */
export function weakSecretReason(secret: string): string | null {
  if (secret.length < 32) return "must be at least 32 characters";
  if (/change-?me|example|placeholder|your[-_]?(jwt|secret)/i.test(secret)) return `is a placeholder; generate one with: ${GENERATE_SECRET_HINT}`;
  if (new Set(secret).size < 12) return `has too little entropy; generate one with: ${GENERATE_SECRET_HINT}`;
  return null;
}

// All configuration is validated at boot: a missing or malformed variable stops the server immediately.
const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    /** PEM CA certificate of the cloud database. When set, the server certificate is verified. */
    DATABASE_CA_CERT: z.string().optional(),
    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    PUBLIC_URL: z.url().optional(),
    SOS_GRACE_SECONDS: z.coerce.number().int().min(0).max(30).default(5),
    TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
    TELEGRAM_BOT_USERNAME: z.string().optional().default(""),
    SEED_RESPONDER_EMAIL: z.email().default("responder@safetrack.local"),
    SEED_RESPONDER_PASSWORD: z.string().min(8).optional(),
  })
  .superRefine((e, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const secretProblem = weakSecretReason(e.JWT_SECRET);
    // The copied placeholder is refused everywhere; the full entropy rule applies in production.
    if (secretProblem && (e.NODE_ENV === "production" || /change-?me/i.test(e.JWT_SECRET))) {
      issue("JWT_SECRET", `JWT_SECRET ${secretProblem}`);
    }
    if (e.NODE_ENV !== "production") return;

    // Production never silently falls back to a dev default.
    if (!e.PUBLIC_URL) issue("PUBLIC_URL", "PUBLIC_URL is required in production (guardian alert links use it)");
    else if (!e.PUBLIC_URL.startsWith("https://")) issue("PUBLIC_URL", "PUBLIC_URL must be https:// in production");

    const pw = e.SEED_RESPONDER_PASSWORD;
    if (!pw) issue("SEED_RESPONDER_PASSWORD", "SEED_RESPONDER_PASSWORD is required in production");
    else if (pw.length < 12 || KNOWN_BAD_PASSWORDS.includes(pw.toLowerCase())) {
      issue("SEED_RESPONDER_PASSWORD", "SEED_RESPONDER_PASSWORD must be at least 12 characters and not a known default");
    }
    if (!e.TELEGRAM_BOT_TOKEN) issue("TELEGRAM_BOT_TOKEN", "TELEGRAM_BOT_TOKEN is required in production");
    if (!e.TELEGRAM_BOT_USERNAME) issue("TELEGRAM_BOT_USERNAME", "TELEGRAM_BOT_USERNAME is required in production");
  })
  .transform((e) => ({
    ...e,
    PUBLIC_URL: e.PUBLIC_URL ?? `http://localhost:${e.PORT}`,
    SEED_RESPONDER_PASSWORD: e.SEED_RESPONDER_PASSWORD ?? DEV_RESPONDER_PASSWORD,
  }));

export type Env = z.output<typeof EnvSchema>;

/** Pure validation of an env object (exported for tests). */
export function parseEnv(source: Record<string, string | undefined>) {
  return EnvSchema.safeParse(source);
}

const parsed = parseEnv(process.env);
if (!parsed.success) {
  console.error("❌ Invalid environment:\n" + z.prettifyError(parsed.error));
  process.exit(1);
}

export const env: Env = parsed.data;
export const isProd = env.NODE_ENV === "production";
