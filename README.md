# SafeTrack

An open-source personal safety system. Hold one button on an Android phone, and the people you trust get a
Telegram alert with your live location, while a responder sees the SOS on a dashboard and works it through to the
end.

<p>
  <img src="docs/images/dashboard.png" alt="Responder dashboard with one active SOS on a dark map" width="68%">
  &nbsp;
  <img src="docs/images/guardian-live.png" alt="Guardian live page on a phone, showing the person's position and a Call 112 button" width="24%">
</p>

[Download the app](#download-the-app) · [Run it locally](#run-it-locally) · [Deploy your own](docs/deployment.md) ·
[Documentation](docs/README.md) · [Contributing](CONTRIBUTING.md)

## How it works

1. **SOS.** Hold the button for 1.5 seconds. The phone sends one request at once, without waiting for GPS, and starts
   sending its location every few seconds. It stays silent (vibration only), in case someone nearby is the threat.
2. **Five seconds to cancel.** The server waits five seconds before alerting anyone, so an accidental press can be
   undone with one tap. A lost cancel means a false alarm; a lost SOS can't happen.
3. **Guardians are alerted.** Every guardian gets a Telegram message with a live-tracking link and a Google Maps
   link. The link opens a page that follows the person's position, no app or account needed.
4. **A responder takes over.** The dashboard rings, shows the person on the map, and walks the responder through
   *Acknowledge → En route → Resolve*. Guardians and the phone see every step. Nobody acknowledges within two
   minutes? Guardians are alerted again.
5. **No signal?** The phone keeps everything in a local queue and sends it when the network returns. With no data at
   all, it opens a ready-made SMS to the guardians with a Maps link.

Location can also be shared without an emergency, for a walk home, for up to 24 hours.

## What's in the repository

| | Path | Built with |
|---|---|---|
| **API** | [`apps/api`](apps/api) | Node 24, Express 5, Socket.io, Prisma 7, PostgreSQL 16, grammY (Telegram) |
| **Web** | [`apps/web`](apps/web) | React 19, Vite, Tailwind CSS 4, MapLibre GL with OpenFreeMap tiles |
| **Android app** | [`apps/mobile`](apps/mobile) | Expo SDK 57, React Native 0.86, expo-location, expo-sqlite |

The web app is two things: the responder dashboard at `/dashboard` and the public guardian page at `/t/:token`.
In production the API serves both, so the whole server is one Docker container plus a database.

```
apps/
  api/          REST API, realtime events, SOS timers and retries, Telegram bot, database schema
  web/          Responder dashboard and guardian live page
  mobile/       Android app
docs/           Guides and reference (start at docs/README.md)
scripts/        Dev runner, incident simulator, API benchmark
Dockerfile      Production image (API + built web app)
render.yaml     One-click deploy on Render
```

## Download the app

**[⬇ Download SafeTrack for Android](https://github.com/CollectingMetrics/paxos/releases/latest/download/SafeTrack.apk)**

Open the link on an Android 8+ phone, tap the downloaded file and allow the install. The app walks you through the
rest. If something gets in the way (Xiaomi battery settings, "unknown apps"), see
[installing the app](docs/android-release.md#installing-the-app-for-users). All versions and checksums are on the
[releases page](https://github.com/CollectingMetrics/paxos/releases).

## Run it locally

You need **Node.js 24**, **Docker Desktop** and **Git**. Everything works the same on Windows, macOS and Linux.

```bash
git clone https://github.com/CollectingMetrics/paxos.git safetrack
cd safetrack
cp apps/api/.env.example apps/api/.env       # Windows: copy apps\api\.env.example apps\api\.env
```

Put a random secret in `JWT_SECRET` in `apps/api/.env`. This prints one:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Then install, start the database and run everything:

```bash
npm run setup      # installs dependencies, starts Postgres in Docker, migrates, creates the responder login
npm run dev        # API on :3000, dashboard on :5173
```

Open <http://localhost:5173/login> and sign in as `responder@safetrack.local` / `Responder@123` (a development-only
default). To see an SOS without a phone, run `npm run simulate:incident` in a second terminal.

The Android app needs JDK 17 and the Android SDK as well: [getting started](docs/getting-started.md#5-android-app).

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | Install API and web dependencies, start the database, migrate, seed |
| `npm run dev` | Database, API and web together; Ctrl+C stops everything |
| `npm test` | API tests, including property tests and the SOS model check |
| `npm test --prefix apps/web` · `npm test --prefix apps/mobile` | Web and mobile tests |
| `npm run typecheck` | Typecheck API and web (`--prefix apps/mobile` for the app) |
| `npm run simulate:incident` | A fake, moving SOS for trying the dashboard |
| `npm run phone` | Build and launch the app on a USB-connected Android phone |
| `npm run db:reset` · `npm run db:studio` | Wipe and reseed the database · browse it |
| `npm run prod:local` | Build and run the production image at <http://localhost:8080> |
| `npm run telegram:check` | Check a Telegram bot token before putting it in production |

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | Full local setup, the Android app, troubleshooting |
| [Architecture](docs/architecture.md) | How the pieces fit together |
| [API reference](docs/api.md) | Endpoints, realtime events, rate limits, errors |
| [Invariants](docs/invariants.md) | The rules the system must never break, and how each is checked |
| [Deployment](docs/deployment.md) | Your own copy online for free (Render, Supabase, Telegram) |
| [Android releases](docs/android-release.md) | Building, signing and publishing the APK |

## Security and privacy

Passwords are hashed with bcrypt. The dashboard session lives in an HttpOnly cookie that page scripts can't read,
and the phone keeps its token in Android's keystore-backed storage. Guardian links are random, stored only as hashes,
and expire. Every route that changes data is rate-limited. Location history not tied to an SOS is deleted after 30
days, and deleting an account deletes everything tied to it.

Found a vulnerability? Please report it privately as described in [SECURITY.md](SECURITY.md), not in a public issue.

## Limits

SafeTrack helps people reach the people they trust. It is not an emergency service and doesn't contact the police;
in danger, call 112. It runs on Android only. The free hosting setup sleeps when idle, so the first request after a
quiet period can take up to a minute; the phone keeps retrying and offers SMS meanwhile.

## Contributing

Bug reports, fixes and improvements are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, the
project's rules, and how to open a pull request. Everyone taking part is expected to follow the
[code of conduct](CODE_OF_CONDUCT.md).

## About the name

The repository is named after Paxos, Leslie Lamport's algorithm for getting machines to agree even when messages
are lost, delayed or arrive out of order. An SOS has to get through under exactly those conditions. The app itself
is called SafeTrack.

## License

[MIT](LICENSE)
