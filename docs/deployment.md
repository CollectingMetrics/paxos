# Deployment

SafeTrack runs as one Docker container (API, web dashboard, guardian page, Telegram bot and background jobs) plus
one PostgreSQL database. This guide deploys it for free on Render and Supabase. Any host that runs a long-lived
Docker container with WebSockets will work the same way.

```
 Android app ───HTTPS + Socket.io──►┌──────────────────────────────────────┐
                                     │  One container                       │
 Responder dashboard ──HTTPS───────► │  Express API          /api/*         │
                                     │  Web app              /login, /dashboard
 Guardian live page ───HTTPS───────► │  Guardian page        /t/:token      │
                                     │  Telegram bot         long polling   │
                                     │  Jobs                 every 5–10 s   │
                                     └──────────┬────────────────┬──────────┘
                                                ▼                ▼
                                          PostgreSQL       Telegram API
```

- **The server must run continuously.** The Telegram bot long-polls, the SOS grace timer and retry jobs tick every
  few seconds, and dashboards hold WebSocket connections. Serverless platforms (Vercel, Netlify, Cloud Run with
  scale-to-zero) can't run it without a rewrite.
- **Run exactly one instance.** Rate limits, the login guard and Telegram polling live in memory, and Telegram
  allows only one poller per bot token. `render.yaml` pins `numInstances: 1`.
- **The APK isn't hosted here.** The server URL is baked into the Android app at build time. See
  [Android releases](android-release.md).

## What you need

| Account | Free plan is enough | Used for |
|---|---|---|
| GitHub | yes | Render builds from your repository |
| [Render](https://render.com) | yes | Hosting the container |
| [Supabase](https://supabase.com) | yes | PostgreSQL |
| Telegram | yes | A bot that sends SOS alerts to guardians |
| [UptimeRobot](https://uptimerobot.com) (optional) | yes | Keeping the free Render instance awake |

Keep every secret below in a password manager. Never commit them, and never paste them into an issue or chat.

## 1. Create the Telegram bot

1. In Telegram, open **@BotFather** (the verified one) and send `/newbot`.
2. Pick a display name (for example `SafeTrack Alerts`) and a username ending in `bot`.
3. BotFather replies with a **token**. That is `TELEGRAM_BOT_TOKEN`. The username without `@` is
   `TELEGRAM_BOT_USERNAME`.

Use a second bot for local development. If the same token polls from two places at once, Telegram returns 409 and
messages go to whichever poller asked first.

## 2. Create the database

1. In Supabase, create a project. Pick the region closest to your users.
2. Open **Connect → Session pooler** and copy the URI. Replace the password placeholder and append
   `?sslmode=require`. That is `DATABASE_URL`.
3. Under **Project Settings → Database → SSL configuration**, download the CA certificate. Its contents are
   `DATABASE_CA_CERT`. With it set, the API verifies the database's certificate; without it the connection is still
   encrypted, but a warning is logged at every boot.

Use the session pooler, not the direct connection: Render has no IPv6 egress, Supabase's direct host is IPv6-only,
and Prisma's migrations need the advisory locks that session mode supports. Don't create tables by hand; the
container applies migrations when it starts.

Neon's free plan doesn't fit this app. The jobs query the database every few seconds, so it never scales to zero
and runs past the monthly compute allowance within a few weeks.

## 3. Choose the responder login

The control-room account is created on first boot from `SEED_RESPONDER_EMAIL` and `SEED_RESPONDER_PASSWORD`.
Production refuses passwords under 12 characters and well-known defaults. The seed only creates the account; it
never resets the password of an existing one.

## 4. Deploy on Render

1. Push the repository to GitHub (or fork this one).
2. In Render, choose **New → Blueprint** and select the repository. Render reads `render.yaml`: one free Docker web
   service with a health check on `/api/health`.
3. Fill in the environment variables it asks for:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | from step 2 |
   | `DATABASE_CA_CERT` | from step 2 (paste the whole PEM; one line with `\n` escapes also works) |
   | `TELEGRAM_BOT_TOKEN` | from step 1 |
   | `TELEGRAM_BOT_USERNAME` | from step 1, without `@` |
   | `SEED_RESPONDER_EMAIL` | from step 3 |
   | `SEED_RESPONDER_PASSWORD` | from step 3 |
   | `PUBLIC_URL` | the service URL Render shows, for example `https://safetrack-xyz.onrender.com` |

   Leave `JWT_SECRET` alone; Render generates it.
4. Apply. The first build takes five to ten minutes. If the log says `PUBLIC_URL …`, copy the real URL from the top of
   the service page into `PUBLIC_URL` and deploy again.

`render.yaml` sets `autoDeploy: true`, so **every push to `main` deploys to production.** Keep `main` green.

## 5. Check it works

- `https://<your-url>/api/health` returns `"ok":true`, `"db":"up"` and `"telegram":"polling"`.
- `https://<your-url>/login` accepts the responder login and shows the dashboard.
- In Telegram, send `/start` to your bot. It answers with a short description.
- From a laptop with the repository cloned, run the end-to-end smoke test. It registers a throwaway user, adds a
  guardian, raises and cancels an SOS inside the grace window (so no alert is sent) and deletes the user again:

  ```bash
  npm run smoke:cloud -- https://<your-url>
  ```

## Changing the Telegram bot

Do this when `/api/health` shows `"telegram": "error"`, when you regenerate the token in @BotFather, or when you
switch to a different bot. The health response's `telegramIssue` says what is wrong:

| `telegramIssue` | Meaning | Fix |
|---|---|---|
| `invalid_token` | Telegram rejected the token: it was mistyped or regenerated | Get the current token (step 1 below) |
| `conflict` | Something else is polling with the same token | Stop the other copy, often a local API started with the production token. Use a separate bot for development. |
| `username_mismatch` | The token belongs to a different bot than `TELEGRAM_BOT_USERNAME` | Set `TELEGRAM_BOT_USERNAME` to the name `telegram:check` prints |
| `not_configured` | `TELEGRAM_BOT_TOKEN` is empty | Set it (step 3) |
| `network` | Telegram couldn't be reached | Usually temporary; the server retries with backoff |

1. In Telegram, open **@BotFather**, send `/token` (or `/revoke` to issue a new one), and pick your bot.
2. Check the token from a clone of this repository. It asks for the token without showing it, confirms Telegram
   accepts it, prints the exact username to use, and tells you if something else is already polling with it:

   ```bash
   npm run telegram:check
   ```

3. In Render, open the service → **Environment**, set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME`, and save.
   Render redeploys by itself.
4. `/api/health` should show `"telegram": "polling"` and no `telegramIssue`.

Changing the token of the same bot keeps every guardian linked. Switching to a **different** bot doesn't: each
guardian has to link again (in the app, open the guardian and tap **Share link again**; they tap **Start**).

## 6. Keep it awake (optional)

Render's free instances sleep after 15 minutes without traffic, and the first request afterwards takes up to a
minute. An SOS is not lost while the server wakes: the phone retries, and after five seconds without an answer it
offers the SMS fallback. To avoid the delay, create an HTTP monitor in UptimeRobot for `https://<your-url>/api/health`
every five minutes. Render's paid plan removes sleeping without code changes.

## Migrations

The container runs `prisma migrate deploy` and the create-only seed on every boot (`MIGRATE_ON_BOOT=true` in
`render.yaml`), because Render's free plan has no pre-deploy command. Both are no-ops when nothing changed. On a paid
plan, uncomment `preDeployCommand` in `render.yaml` and set `MIGRATE_ON_BOOT=false`.

Never edit a migration that has been applied anywhere; add a new one. When Prisma generates a migration that drops
`incident_one_open_per_user`, delete that statement: the partial unique index can't be expressed in
`schema.prisma`. `npm run db:verify-invariants --prefix apps/api` checks it is present.

## Troubleshooting

| Log message | Cause |
|---|---|
| `Invalid environment` | A variable is missing or too weak. The log names it. |
| `P1001: Can't reach database server` | Wrong URI. Use the session pooler, check the password and `sslmode=require`. |
| `self-signed certificate in certificate chain` | `DATABASE_CA_CERT` is not your provider's CA. |
| `database TLS is not verified` (warning) | `DATABASE_CA_CERT` isn't set. The app works; set it to verify the database. |
| `telegram polling failed` | See [changing the Telegram bot](#changing-the-telegram-bot); the line's `issue` field names the cause. |

## Known limits of the free setup

- One instance. Telegram polling, rate limits and the login guard are in memory.
- Cold starts of up to a minute without a keep-alive ping.
- Supabase free: 500 MB, no automatic backups, and the project pauses after a week with no database activity at all.
- Android only, installed from an APK rather than the Play Store.
