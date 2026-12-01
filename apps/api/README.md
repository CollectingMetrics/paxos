# SafeTrack API

The server: REST API, Socket.io realtime events, the SOS grace timer and background jobs, the Telegram bot, and in
production the built web app. Node 24, Express 5, Prisma 7 on PostgreSQL 16.

```bash
npm run dev          # from the repository root: database + API + web
npm test             # tests (needs the database: npm run db:up)
npm run typecheck
```

| Path | What lives there |
|---|---|
| `src/server.ts` | Process entry: HTTP server, Socket.io, jobs, graceful shutdown |
| `src/app.ts` | Express app: security headers, CORS, rate limits, routes, static web app |
| `src/env.ts` | Every environment variable, validated at boot |
| `src/contracts.ts` | Request and response shapes shared with the web and phone apps |
| `src/modules/auth` | Register, login, refresh, logout, account deletion |
| `src/modules/guardians` | Guardians and their Telegram links |
| `src/modules/incidents` | SOS: state machine, status changes, jobs (grace, dispatch, retries, escalation, retention) |
| `src/modules/tracking` | Location uploads, location shares, the public guardian endpoint |
| `src/modules/responder` | Dashboard endpoints |
| `src/modules/notify` | Telegram bot and guardian alert delivery |
| `src/realtime` | Socket.io rooms and authorisation |
| `src/middleware` | Auth, validation, rate limits, errors |
| `prisma/` | Schema, migrations, seed |
| `test/` | Example, property and model-check tests |
| `scripts/` | Production entrypoint, cloud smoke test, schema invariant check |

Configuration: copy `.env.example` to `.env`. Every variable is documented there and in
[getting started](../../docs/getting-started.md#2-configure-environment-files).

More: [API reference](../../docs/api.md) · [architecture](../../docs/architecture.md) ·
[invariants](../../docs/invariants.md) · [testing](../../docs/testing.md)
