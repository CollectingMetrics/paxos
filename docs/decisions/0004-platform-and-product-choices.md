# ADR-0004: Platform and product choices

**Status:** accepted · **Date:** 2026-10-11

A record of decisions made while building SafeTrack that aren't covered by ADRs 1–3, with the reason for each.
Change one by writing a new ADR that supersedes it.

## Platform

| Decision | Why |
|---|---|
| Android only. iOS is out of scope. | iOS background location needs a paid Apple developer account and different OS behaviour; the target users mostly carry Android phones. |
| The app runs as an Expo development build, not in Expo Go. | Background location and a foreground service need native code that Expo Go doesn't include. |
| Three independent npm projects under `apps/`, no workspaces. | Expo and Metro are fragile in monorepo setups; separate lockfiles keep each app reproducible. |
| TypeScript 6 everywhere, Node 24, Prisma 7 with the `pg` driver adapter, `bcryptjs`. | No native Node add-ons to compile, so installs behave the same on Windows, macOS and Linux. |

## Alerts and safety behaviour

| Decision | Why |
|---|---|
| Guardians are alerted on Telegram; the phone falls back to SMS when it has no data. | Telegram bots are free and instant. Bulk SMS in India needs DLT registration and costs money, and a server can't reach a phone that is offline anyway. |
| Linking a guardian needs them to tap a one-time Telegram link. | That tap is the guardian's consent to receive alerts. |
| The SOS is silent on the phone (haptics only). | The person may be near the threat. |
| Ending an active SOS takes one tap ("I'm safe") plus a confirmation, with no PIN. | Simplicity under stress. The trade-off (a coerced cancel can't be detected) is accepted and documented. |
| The app never says "Protected" or "You're safe", only "Ready". | It can't promise safety. |
| There is no police integration; "Call 112" is one tap everywhere. | India's ERSS-112 has no public API. |
| Sessions renew themselves, and SOS plus "Call 112" work from the login screen. | An expired session must never block an emergency. |

## Hosting and web

| Decision | Why |
|---|---|
| Render free plan for the container, Supabase free plan for Postgres, an uptime ping to keep it warm. | Zero cost. Render runs a long-lived container with WebSockets; Supabase has no compute-hour cap. Serverless hosts can't run the bot, the jobs or WebSockets. |
| The web dashboard keeps its session in an HttpOnly, Secure, SameSite=Strict cookie; the phone keeps a bearer token in SecureStore. | Page scripts can't read the cookie, so an injected script can't steal the session. |
| Maps use MapLibre GL with OpenFreeMap vector tiles. | No API key, no quota, no card on file; vector tiles stay sharp at any zoom. |
| Google Maps links are plain `https://www.google.com/maps/search/?api=1&query=lat,lng` URLs. | Opens in the guardian's Maps app without any key. |
