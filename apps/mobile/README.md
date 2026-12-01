# SafeTrack Android app

Expo SDK 57 and React Native 0.86. Android only. It runs as a development build (not Expo Go), because background
location needs native code.

```bash
npm install --prefix apps/mobile
npm run phone          # from the repository root: build, install and launch on a USB phone
npm test --prefix apps/mobile
npm run typecheck --prefix apps/mobile
```

Setup, emulators and troubleshooting: [getting started](../../docs/getting-started.md#5-android-app). Release builds
and signing: [Android releases](../../docs/android-release.md).

| Path | What lives there |
|---|---|
| `app/` | Screens (Expo Router, one file per screen) |
| `src/sos` | The SOS engine and its state machine |
| `src/tracking` | Background GPS: modes, the location task, heartbeat |
| `src/outbox` | Offline queue in SQLite: what to send next, retries, eviction |
| `src/api` | HTTP client and wire types |
| `src/realtime` | Socket.io connection |
| `src/notifications`, `src/permissions` | Ongoing notification, lock-screen SOS action, permission flows |
| `src/store` | App state (zustand) |
| `src/ui`, `src/theme`, `src/i18n` | Components, design tokens, all user-facing text |
| `plugins/` | Expo config plugin that hardens the Android build (signing, HTTPS only, no backup) |
| `index.ts` | Entry: registers the background tasks before the router starts |

Rules: screens never call `fetch`, GPS or SQLite directly; add packages with `npx expo install`; and an SOS never
waits for GPS, the network or the server.
