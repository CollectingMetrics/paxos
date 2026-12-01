import { Bot, GrammyError } from "grammy";
import { prisma } from "../../db.js";
import { env } from "../../env.js";
import { logger } from "../../lib/logger.js";

/**
 * Guardian alerts go through a Telegram bot (free, instant, no SMS registration needed).
 * A guardian links once by opening t.me/<bot>?start=<linkToken> and tapping Start;
 * Telegram only lets a bot message people who started it, so this is also the consent step.
 * Long polling is used (no public webhook URL needed). Only ONE process may poll per bot token.
 */
const bot = env.TELEGRAM_BOT_TOKEN ? new Bot(env.TELEGRAM_BOT_TOKEN) : null;

/**
 * An outgoing message gives up after 10 s (grammY's client default is 500 s). Dispatch sends to all
 * guardians in parallel, so a whole dispatch ends well inside the 2-min DISPATCH_LEASE_MS and a slow Telegram can't
 * make the recovery sweep re-claim it and alert twice. Set per call (an AbortSignal), not on the client: a client
 * timeout would also cut the 30 s getUpdates long poll.
 */
export const TELEGRAM_SEND_TIMEOUT_MS = 10_000;

export const telegramLink = (linkToken: string) =>
  env.TELEGRAM_BOT_USERNAME ? `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=${linkToken}` : null;

export type SendResult = { ok: true } | { ok: false; error: string };

type SendApi = { sendMessage: (chatId: string, text: string, other: object, signal: AbortSignal) => Promise<unknown> };

/** Exported for tests: one bounded send through any Bot API-like client. */
export async function sendVia(
  api: SendApi,
  chatId: string,
  text: string,
  ctx: { guardianId?: string } = {},
  timeoutMs = TELEGRAM_SEND_TIMEOUT_MS,
): Promise<SendResult> {
  try {
    await api.sendMessage(chatId, text, { link_preview_options: { is_disabled: true } }, AbortSignal.timeout(timeoutMs));
    return { ok: true };
  } catch (err) {
    const error = err instanceof GrammyError ? err.description : (err as Error).message;
    // Never log the chat id (a personal identifier); the guardian id is enough to debug.
    logger.warn({ guardianId: ctx.guardianId, code: err instanceof GrammyError ? err.error_code : undefined }, "telegram send failed");
    return { ok: false, error };
  }
}

export async function sendTelegram(chatId: string, text: string, ctx: { guardianId?: string } = {}): Promise<SendResult> {
  if (!bot) return { ok: false, error: "Telegram bot not configured" };
  return sendVia(bot.api as unknown as SendApi, chatId, text, ctx);
}

// ─────────────────────────── /start <linkToken> ───────────────────────────
export const START_REPLIES = {
  hello: "👋 This is the SafeTrack alert bot. Open the guardian link you were sent to connect.",
  invalid: "❌ This guardian link is invalid or was removed. Ask for a new one.",
  expired: "⌛ This guardian link has expired (links last 24 hours). Ask for a new one in the SafeTrack app.",
  used: "🔒 This guardian link was already used. For safety each link works only once. Ask for a new one in the SafeTrack app.",
  alreadyYou: (user: string) => `✅ You are already connected as a SafeTrack guardian for ${user}.`,
  linked: (user: string) =>
    `✅ You are now a SafeTrack guardian for ${user}.\n\nIf ${user} presses SOS, you will get an alert here with a live location link.`,
  replaced: (user: string) =>
    `ℹ️ ${user} connected a different Telegram account for this guardian. You will no longer get SafeTrack alerts for ${user}.`,
} as const;

/**
 * Handler for `/start <token>` (exported for tests). A token links at most once and only within 24 h
 *, so a forwarded or replayed link can never silently take over a guardian's alerts.
 * Re-linking a different chat needs a fresh link from the user (POST /api/guardians/:id/link).
 */
export async function handleStart(
  token: string | undefined,
  chat: { id: string; name: string | null },
  now = new Date(),
): Promise<{ reply: string; notifyOld?: { chatId: string; text: string } }> {
  if (!token) return { reply: START_REPLIES.hello };
  const guardian = await prisma.guardian.findUnique({ where: { linkToken: token }, include: { user: { select: { name: true } } } });
  if (!guardian) return { reply: START_REPLIES.invalid };
  const user = guardian.user.name;
  if (!guardian.linkExpiresAt) {
    return { reply: guardian.telegramChatId === chat.id ? START_REPLIES.alreadyYou(user) : START_REPLIES.used };
  }
  if (guardian.linkExpiresAt <= now) return { reply: START_REPLIES.expired };

  // Consume atomically: only one /start can win a token, even if two arrive at the same moment.
  const { count } = await prisma.guardian.updateMany({
    where: { id: guardian.id, linkToken: token, linkExpiresAt: { gt: now } },
    data: { telegramChatId: chat.id, telegramName: chat.name, linkedAt: now, linkExpiresAt: null },
  });
  if (count === 0) return { reply: START_REPLIES.used };
  logger.info({ guardianId: guardian.id, relink: guardian.telegramChatId !== null }, "guardian linked telegram");
  const old = guardian.telegramChatId;
  return {
    reply: START_REPLIES.linked(user),
    notifyOld: old && old !== chat.id ? { chatId: old, text: START_REPLIES.replaced(user) } : undefined,
  };
}

// ─────────────────────────── polling with backoff ───────────────────────────
export type TelegramState = "off" | "starting" | "polling" | "error";
/**
 * Why Telegram isn't working, for /api/health and the logs. Never contains the token.
 * - not_configured: TELEGRAM_BOT_TOKEN is empty.
 * - invalid_token: Telegram rejected the token (401/404): it was mistyped or regenerated in @BotFather.
 * - conflict: another process polls with the same token (409). Only one poller per token is allowed.
 * - network: Telegram couldn't be reached.
 * - username_mismatch: polling works, but the token belongs to a different bot than TELEGRAM_BOT_USERNAME,
 *   so guardian links (t.me/<username>) point at the wrong bot.
 */
export type TelegramIssue = "not_configured" | "invalid_token" | "conflict" | "network" | "username_mismatch" | "other";
let state: TelegramState = "off";
let issue: TelegramIssue | null = null;
let stopping = false;
let restartTimer: NodeJS.Timeout | null = null;
let attempt = 0;
const MAX_BACKOFF_MS = 5 * 60_000;

export const telegramState = (): TelegramState => state;
export const telegramIssue = (): TelegramIssue | null => issue;

const issueFor = (err: unknown): TelegramIssue => {
  const code = (err as { error_code?: unknown } | null)?.error_code;
  if (code === 401 || code === 404) return "invalid_token";
  if (code === 409) return "conflict";
  return typeof code === "number" ? "other" : "network";
};

/** Polling started as `@actual`. Flags a token that belongs to a different bot than the configured username. */
export function markTelegramPolling(actual: string, configured: string) {
  state = "polling";
  attempt = 0;
  const norm = (u: string) => u.replace(/^@/, "").toLowerCase();
  issue = configured && norm(actual) !== norm(configured) ? "username_mismatch" : null;
  if (issue) {
    logger.error(
      { actual: `@${actual}`, configured: `@${norm(configured)}` },
      "TELEGRAM_BOT_USERNAME doesn't match the bot token: guardian links point at the wrong bot",
    );
  } else {
    logger.info(`🤖 telegram bot @${actual} polling`);
  }
}
export const telegramBackoffMs = (n: number) => Math.min(MAX_BACKOFF_MS, 2000 * 2 ** n);

/** Wraps `bot.start` so a rejection (401 bad token, 409 second poller, network) never becomes unhandled. */
export function superviseTelegramPolling(start: () => Promise<void>) {
  if (stopping) return;
  state = "starting";
  start()
    .then(() => {
      // start resolves when polling stops: either our stop or an unexpected end.
      if (stopping) state = "off";
      else scheduleRestart(new Error("polling ended unexpectedly"), start);
    })
    .catch((err: unknown) => scheduleRestart(err, start));
}

function scheduleRestart(err: unknown, start: () => Promise<void>) {
  if (stopping) {
    state = "off";
    return;
  }
  state = "error";
  issue = issueFor(err);
  const code = (err as { error_code?: unknown } | null)?.error_code;
  const wait = telegramBackoffMs(attempt++);
  logger.error({ code, issue, retryInMs: wait }, "telegram polling failed; retrying (see docs/deployment.md#changing-the-telegram-bot)");
  restartTimer = setTimeout(() => superviseTelegramPolling(start), wait);
  restartTimer.unref?.();
}

export function startTelegramBot() {
  if (!bot) {
    issue = "not_configured";
    logger.warn("TELEGRAM_BOT_TOKEN not set — guardian alerts are disabled");
    return;
  }

  bot.command("start", async (ctx) => {
    const from = ctx.from;
    const name = from ? [from.first_name, from.last_name].filter(Boolean).join(" ") || from.username || null : null;
    const result = await handleStart(ctx.match?.trim(), { id: String(ctx.chat.id), name });
    await ctx.reply(result.reply);
    if (result.notifyOld) await sendTelegram(result.notifyOld.chatId, result.notifyOld.text);
  });

  bot.catch((err) => logger.error({ err: err.error }, "telegram bot error"));
  stopping = false;
  const b = bot;
  superviseTelegramPolling(() =>
    b.start({
      drop_pending_updates: false,
      onStart: (me) => markTelegramPolling(me.username, env.TELEGRAM_BOT_USERNAME),
    }),
  );
}

export async function stopTelegramBot() {
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;
  try {
    await bot?.stop();
  } catch (err) {
    logger.warn({ err }, "telegram stop failed");
  }
  state = "off";
}

/** Test hook: reset supervisor state. */
export function __resetTelegramSupervisor() {
  stopping = false;
  attempt = 0;
  state = "off";
  issue = null;
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;
}
