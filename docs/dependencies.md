# Dependencies

Every npm package used by SafeTrack, by app, and why it is there. The toolchain (Node, JDK, Android SDK, Docker) is in [requirements](requirements.md).

- Each app has its **own** `package.json` and `package-lock.json` (there are no npm workspaces). Install with `npm ci` for exact, reproducible versions.
- The repo root has **no dependencies**. Its scripts are npm one-liners plus zero-dependency Node helpers in `scripts/`.
- No package needs a native compiler (`node-gyp`). Everything installs the same on Windows, macOS and Linux.
- Mobile packages must be added with `npx expo install <pkg>` so the versions match Expo SDK 57.

| App | Install | Runtime |
|---|---|---|
| `apps/api` | `npm ci --prefix apps/api` (part of `npm run setup`) | Node 24, ESM |
| `apps/web` | `npm ci --prefix apps/web` (part of `npm run setup`) | Browser, built by Vite |
| `apps/mobile` | `npm install --prefix apps/mobile` | Android (Hermes) |

---

## API: `apps/api`

### Runtime

| Package | Version | Why |
|---|---|---|
| `express` | ~5.2 | HTTP server and routing (Express 5 forwards async errors natively) |
| `socket.io` | ~4.8 | Server → client real-time fan-out (dashboard, guardian page, phone) |
| `prisma` · `@prisma/client` | ~7.10 | Migrations + typed DB client, generated into `src/generated/prisma` |
| `@prisma/adapter-pg` · `pg` | ~7.10 · ^8.23 | Prisma 7 driver adapter on the plain `pg` driver (no Rust query engine binary) |
| `zod` | ~4.6 | Validation of every request body and of the environment at boot |
| `jose` | ~6.2 | JWT signing/verification for sessions |
| `bcryptjs` | ^3.0 | Password hashing in pure JS (no native build) |
| `helmet` | ~8.3 | Security headers + Content Security Policy |
| `cors` · `cookie-parser` · `compression` | ^2.8 · ^1.4 · ^1.8 | CORS, the HttpOnly session cookie, gzip |
| `express-rate-limit` | ~8.7 | Per-route rate limits (login, SOS, uploads, public tracking) |
| `grammy` | ~1.46 | Telegram bot: guardian linking and SOS alerts (long polling) |
| `pino` · `pino-http` | ~10.4 · ~11.0 | Structured JSON logs with redaction of secrets |
| `dotenv` | ^18 | Loads `apps/api/.env` |
| `tsx` | ~4.23 | Runs TypeScript directly in dev (`tsx watch`) and for the seed and simulator scripts |

### Development

| Package | Why |
|---|---|
| `typescript` ~6.0 | Typecheck + production build to `dist/` |
| `vitest` ^5 · `supertest` ^7 | Unit + HTTP integration tests (against a separate `<db>_test` database) |
| `pino-pretty` | Readable logs in dev |
| `@types/*` | Types for Node 24, Express 5, pg, cors, compression, cookie-parser, supertest |

---

## Web: `apps/web`

### Runtime

| Package | Version | Why |
|---|---|---|
| `react` · `react-dom` | ^19.3 | UI |
| `react-router` | ~8.4 | Routes: `/login`, `/dashboard`, `/dashboard/incidents/:id`, `/t/:token` |
| `maplibre-gl` | ^6.13 | WebGL vector map with OpenFreeMap tiles (no API key, no quota) |
| `socket.io-client` | ~4.8 | Live incident and location updates |
| `lucide-react` | ^1.52 | Icons |
| `@fontsource-variable/bricolage-grotesque` · `@fontsource-variable/instrument-sans` · `@fontsource/jetbrains-mono` | ^5.3 | Self-hosted fonts (display, body, mono) |

### Development

| Package | Why |
|---|---|
| `vite` ~8.3 · `@vitejs/plugin-react` ~6.1 | Dev server (proxies `/api` + `/socket.io` to :3000) and production bundle |
| `tailwindcss` · `@tailwindcss/vite` ~4.3 | Styling (Tailwind 4, CSS-first config) |
| `typescript` ~6.0 | Typecheck |
| `vitest` ^5 · `jsdom` · `@testing-library/react` · `@testing-library/jest-dom` · `@testing-library/user-event` | Component tests |
| `@types/react` · `@types/react-dom` | Types |

---

## Mobile: `apps/mobile`

Expo SDK 57 / React Native 0.86.3 / React 19.2.3. Android only. Runs as a **development build** (`expo-dev-client`), not Expo Go.

### Core

| Package | Why |
|---|---|
| `expo` · `react-native` · `react` | Framework |
| `expo-router` | File-based navigation (`app/`) |
| `expo-dev-client` | Custom dev build (Expo Go can't run background location) |
| `zustand` | App state |
| `socket.io-client` | Live incident status from the server |

### Safety features

| Package | Why |
|---|---|
| `expo-location` · `expo-task-manager` | Foreground-service GPS tracking that keeps running with the screen off |
| `expo-sqlite` | Durable outbox: SOS requests and location fixes survive offline periods and app kills |
| `@react-native-community/netinfo` | Detects reconnection to flush the outbox |
| `expo-sms` | SMS fallback to guardians when there is no data connection |
| `expo-secure-store` | Session token in Android Keystore-backed storage |
| `expo-notifications` | Foreground-service notification and status alerts |
| `expo-haptics` · `expo-keep-awake` | SOS hold feedback; screen stays on during the countdown |
| `expo-battery` | Battery level sent with location fixes; battery-optimization check |
| `expo-crypto` | Client-generated UUIDs (idempotent SOS) |
| `expo-intent-launcher` · `expo-linking` | Opening Android battery/permission settings; deep links |

### UI and platform

| Package | Why |
|---|---|
| `react-native-svg` · `@expo/vector-icons` | Icons and vector graphics |
| `react-native-safe-area-context` · `react-native-screens` | Insets and native screen containers |
| `expo-font` · `@expo-google-fonts/{bricolage-grotesque, instrument-sans, inter}` | Fonts |
| `expo-splash-screen` · `expo-status-bar` · `expo-system-ui` · `expo-asset` · `expo-constants` | Splash, system bars, assets, config |
| `expo-build-properties` | Android build settings (cleartext HTTP disabled) |

### Development

| Package | Why |
|---|---|
| `typescript` ~6.0 | Typecheck |
| `jest` ~29.7 · `jest-expo` | Unit tests |
| `@types/jest` · `@types/react` | Types |

The native Android project (`apps/mobile/android/`) is **generated** by `expo prebuild` / `expo run:android` and is git-ignored. `app.json` and `plugins/` are the source of truth.

---

## Production image

The `Dockerfile` uses `node:24-alpine` in 4 stages: build web → compile API → install runtime deps only (`npm ci --omit=dev`) → runtime with `openssl` and `tini`. The runtime image contains no TypeScript, no tests and no mobile code.
