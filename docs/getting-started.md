# Local Setup Guide

From a fresh clone to the dashboard, then the Android app on a real phone. Works on Windows, macOS and Linux. Where commands differ, both are shown.

Install the toolchain first: [requirements](requirements.md).

---

## 1. Clone

```bash
git clone <repo-url> safetrack
cd safetrack
```

> **Windows:** clone to a short path without spaces (e.g. `C:\dev\safetrack`) and enable long paths ([requirements § Windows](requirements.md#windows-1011-x64-or-arm64)). Otherwise native Android builds can fail.

## 2. Configure environment files

**API**: copy the template:

```bash
cp apps/api/.env.example apps/api/.env          # macOS / Linux
copy apps\api\.env.example apps\api\.env        # Windows (cmd or PowerShell)
```

Generate a JWT secret and paste it into `JWT_SECRET=` in `apps/api/.env`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

That's the only required edit. What each variable does:

| Variable | Dev value | Notes |
|---|---|---|
| `DATABASE_URL` | `postgresql://safetrack:safetrack@localhost:5432/safetrack` | Matches `docker-compose.yml` |
| `JWT_SECRET` | *(generated)* | 32+ chars. The API won't boot without it |
| `PUBLIC_URL` | `http://localhost:3000` | Base for guardian links. Must be `https://` in production |
| `PORT` · `SOS_GRACE_SECONDS` | `3000` · `5` | |
| `TELEGRAM_BOT_TOKEN` · `TELEGRAM_BOT_USERNAME` | empty | Optional in dev. Use a separate dev bot from `@BotFather` to test alerts |
| `SEED_RESPONDER_EMAIL` | `responder@safetrack.local` | Dashboard login created by the seed |
| `SEED_RESPONDER_PASSWORD` | *(leave commented out)* | Unset → dev default `Responder@123`. If set: 8+ chars (12+ in production). Don't leave it as an empty `=` |

**Mobile** (only if you'll run the app):

```bash
cp apps/mobile/.env.example apps/mobile/.env      # macOS / Linux
copy apps\mobile\.env.example apps\mobile\.env    # Windows
```

`EXPO_PUBLIC_API_URL=http://localhost:3000` works for a USB phone and for the emulator, because both use `adb reverse`.

## 3. Install, database, seed

Start **Docker Desktop** first, then:

```bash
npm run setup
```

This runs `npm ci` for `apps/api` and `apps/web`, starts Postgres 16 in Docker (`npm run db:up`), applies migrations and generates the Prisma client (`npm run db:migrate`), and creates the responder account (`npm run db:seed`).

| Database task | Command |
|---|---|
| Start / stop Postgres | `npm run db:up` / `npm run db:down` |
| Re-apply migrations + regenerate client | `npm run db:migrate` |
| Wipe and reseed | `npm run db:reset` |
| Browse data | `npm run db:studio` (http://localhost:5555) |

## 4. Run the API and dashboard

```bash
npm run dev
```

This starts the DB, the API on http://localhost:3000 (auto-reload) and the web app on http://localhost:5173. Output is prefixed `[api]` / `[web]`, and Ctrl+C stops both. To run them in separate terminals, use `npm run dev:api` and `npm run dev:web`.

- Dashboard: http://localhost:5173/login, then sign in as `responder@safetrack.local` / `Responder@123`.
- Health check: http://localhost:3000/api/health returns `{"ok":true,"db":"up",...}`.

**Try it without a phone.** In a second terminal, run:

```bash
npm run simulate:incident
```

It creates a test user, triggers an SOS near Cubbon Park (Bengaluru) and moves the location every 3 s. The dashboard should sound the alarm and show the moving marker. Ctrl+C cancels the incident through the API. The simulator only runs against a local database.

---

## 5. Android app

### 5.1 Phone preparation (once)

1. **Settings → About phone →** tap *Build number* 7 times. On Xiaomi/POCO/Redmi, tap *OS version* instead.
2. **Developer options →** enable *USB debugging*. On Xiaomi/POCO also enable *Install via USB* and *USB debugging (Security settings)*.
3. Connect by USB, choose *File transfer*, and accept *Allow USB debugging* (tick *Always allow*).
4. Check that `adb devices` lists the phone as `device`.

### 5.2 First build and run

```bash
npm install --prefix apps/mobile      # once
npm run dev                           # terminal 1: API must be running
npm run phone                         # terminal 2: adb reverse + build + install + start Metro
```

The first build takes 5–15 minutes (Gradle downloads, native compile). It builds only `arm64-v8a`, which every modern phone uses. Later runs reuse the installed app:

```bash
npm run phone:connect                 # after every USB reconnect (re-creates adb reverse)
cd apps/mobile
npx expo start --dev-client           # start Metro; open SafeTrack on the phone
```

Rebuild native code (`npm run phone`) only after you change `app.json`, `plugins/` or add a native package.

### 5.3 Emulator instead of a phone

Create an AVD (Android Studio → Device Manager, API 36) and start it. Then:

```bash
npm run phone:connect
npm run android:emulator --prefix apps/mobile
```

`android:emulator` builds `x86_64` on Intel/AMD PCs and `arm64-v8a` on Apple Silicon/ARM, matching the emulator image. Background-location and SMS behaviour is only realistic on a real phone.

### 5.4 Standalone release APK (demo without a laptop)

```bash
npm run phone:build:standalone       # gradlew assembleRelease (arm64-v8a)
npm run phone:install:standalone     # adb install the APK
```

Set `EXPO_PUBLIC_API_URL` in `apps/mobile/.env` to your deployed `https://` URL first, because release builds refuse plain-HTTP and private-network API URLs. Signing is covered in [Android releases](android-release.md).

---

## 6. Tests and checks

| Check | Command |
|---|---|
| Typecheck API + web | `npm run typecheck` |
| Typecheck mobile | `npm run typecheck --prefix apps/mobile` |
| API tests (Docker DB must be up; uses a separate `safetrack_test` database) | `npm test` |
| Web tests | `npm test --prefix apps/web` |
| Mobile tests | `npm test --prefix apps/mobile` |
| DB invariants (partial unique index present) | `npm run db:verify-invariants --prefix apps/api` |
| Production image locally | `npm run prod:local`, then http://localhost:8080 |

---

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| `Could not start the database` / `ECONNREFUSED 5432` | Start Docker Desktop. If port 5432 is taken by a local Postgres, stop that service (Windows: *Services* → postgresql → Stop; macOS: `brew services stop postgresql`; Linux: `sudo systemctl stop postgresql`) |
| API exits with `Invalid environment` | Read the listed variable. Usually `JWT_SECRET` is empty, or `SEED_RESPONDER_PASSWORD=` is present but empty (comment it out) |
| `Cannot find module …/generated/prisma` | `npm run db:generate --prefix apps/api` (after a fresh clone or schema change) |
| Phone: `Network request failed` | Re-run `npm run phone:connect` (USB reconnect clears `adb reverse`) and check the API is running |
| `adb devices` empty or `unauthorized` | Unlock the phone and accept the prompt. On Windows, install the phone maker's USB driver. Try another cable/port |
| Gradle: `Unsupported class file major version` | Wrong Java. `java -version` must be 17. Point `JAVA_HOME` at JDK 17 and open a new terminal |
| `SDK location not found` | Set `ANDROID_HOME` ([requirements § 4](requirements.md#4-install-by-operating-system)) and open a new terminal |
| Windows: CMake/Ninja errors about path length, `Filename longer than 260 characters` | Enable long paths and move the repo to a short path such as `C:\dev\safetrack` |
| `INSTALL_FAILED_NO_MATCHING_ABIS` on the emulator | Use `npm run android:emulator --prefix apps/mobile` (not `npm run phone`) |
| Metro shows stale code | `cd apps/mobile` then `npx expo start --dev-client --clear` |
| A new migration wants to `DROP INDEX "incident_one_open_per_user"` | Delete that statement from the generated SQL. This partial unique index (one open SOS per user) can't be expressed in `schema.prisma`. Then run `npm run db:verify-invariants --prefix apps/api` |
