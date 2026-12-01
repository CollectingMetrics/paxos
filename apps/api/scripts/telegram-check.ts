/**
 * Check a Telegram bot token before putting it in production.
 *
 *   npm run telegram:check                      # asks for the token (input hidden)
 *   TELEGRAM_BOT_TOKEN=... npm run telegram:check
 *
 * The token is read from the environment or a hidden prompt, never from the command line, so it stays out of
 * your shell history. It is only sent to api.telegram.org. Prints the bot's username (the value for
 * TELEGRAM_BOT_USERNAME) and whether anything else is already polling with the token.
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

async function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const answer = new Promise<string>((resolve) => rl.question(question, resolve));
  muted = true;
  const value = await answer;
  rl.close();
  process.stdout.write("\n");
  return value.trim();
}

type TgResponse<T> = { ok: true; result: T } | { ok: false; error_code: number; description: string };

async function call<T>(token: string, method: string, params: Record<string, string> = {}): Promise<TgResponse<T>> {
  const url = new URL(`https://api.telegram.org/bot${token}/${method}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  return (await res.json()) as TgResponse<T>;
}

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() || (await askHidden("Bot token from @BotFather: "));
  if (!/^\d+:[\w-]{30,}$/.test(token)) {
    console.error("✗ That doesn't look like a bot token (expected <digits>:<35 characters>). Copy it again from @BotFather.");
    process.exit(1);
  }

  const me = await call<{ username: string; first_name: string }>(token, "getMe");
  if (!me.ok) {
    console.error(`✗ Telegram rejected the token (${me.error_code}: ${me.description}).`);
    console.error("  In @BotFather send /token, pick your bot, and copy the current token.");
    process.exit(1);
  }
  console.log(`✓ Token is valid for @${me.result.username} (${me.result.first_name})`);

  const hook = await call<{ url: string }>(token, "getWebhookInfo");
  if (hook.ok && hook.result.url) {
    console.log("• A webhook is set on this bot. SafeTrack uses polling and removes it when it starts; nothing to do.");
  }

  const updates = await call<unknown[]>(token, "getUpdates", { timeout: "0", limit: "1" });
  if (!updates.ok && updates.error_code === 409) {
    console.log("• Something is already polling with this token. That's expected if this is the token your running");
    console.log("  server uses. Otherwise stop the other copy (often a local API started with the production token):");
    console.log("  Telegram allows only one poller per token.");
  } else {
    console.log("✓ Nothing else is polling with this token.");
  }

  console.log(`
Next steps:
  1. In Render, open the safetrack service, then Environment, and set:
       TELEGRAM_BOT_TOKEN    = the token you just checked
       TELEGRAM_BOT_USERNAME = ${me.result.username}
  2. Save. Render redeploys on its own.
  3. Open https://<your-server>/api/health: "telegram" should be "polling" with no "telegramIssue".
  4. If you switched to a different bot, every guardian must link again: in the app, open the guardian and
     tap "Share link again", then they tap Start in Telegram.`);
}

main().catch((err: unknown) => {
  console.error(`✗ Couldn't reach Telegram: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
