# ADR-003: Fail-safe SOS (server-held grace) + in-system response lifecycle

**Status:** accepted · **Date:** 2026-10-07 · supersedes the SOS sequence and CAD webhook from the original design

## Context
The original flow needed the phone to send `SOS_ACTIVE` at T+3 s, so a snatched or offline phone meant no alert. The "offline SMS" was sent from the server, which can't hear an offline phone. "Police CAD" has no real API (ERSS-112 is public-facing only through calls and its own app). Emergency response management was otherwise undesigned.

## Decision
1. The phone sends **one** idempotent `POST /incidents` immediately (with a phone-generated UUID). The server stores `graceUntil = now + 5 s`. The scheduler atomically activates after the grace period unless a cancel arrived. A lost cancel produces a false alarm; a lost SOS can't happen.
2. One open incident per user (partial unique index), so repeat presses fold into it.
3. Fan-out writes a `Notification` row per guardian × channel, with retry and visible status.
4. Offline fallback is **phone-side SMS** (Android direct send, iOS composer).
5. Responders are an in-system role with a web dashboard and the state machine PENDING → ACTIVE → ACKNOWLEDGED → RESPONDING → RESOLVED (+ CANCELLED, FALSE_ALARM). Every transition is audited and broadcast. "Call 112" is a one-tap action everywhere.
6. Telegram is the primary free guardian channel, then SMS (Twilio trial with verified numbers / Fast2SMS), then email. Push is used for app users.

## Consequences
- ✅ Every one of the 3 graded capabilities has a concrete, testable flow.
- ⚠️ Guardians must tap the Telegram link once. This doubles as the consent step.
- ⚠️ False alarms are possible when a cancel is lost. Responders have a FALSE_ALARM outcome for that.
