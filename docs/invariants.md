# Invariants

These are the rules SafeTrack depends on to be safe. Most of them are not written down anywhere in the code; they
hold because several pieces cooperate. This page lists each one, where it is enforced, and how it is checked.

"Checked" means one of three things:

- **Model check**: an exhaustive search over every reachable state of a model of the system. A pass is a proof
  for that model. See [the SOS lifecycle model](#the-sos-lifecycle-model).
- **Property test**: [fast-check](https://fast-check.dev) generates hundreds of inputs and tries to break the rule,
  then shrinks any failure to the smallest example.
- **Example test**: a regular test for one scenario.

## SOS and incidents

| # | Invariant | Enforced by | Checked by |
|---|---|---|---|
| I1 | An SOS cancelled inside the grace window never alerts anyone. | Server-held grace (`graceUntil`), dispatcher only claims live incidents | Model check S1 |
| I2 | No guardian is alerted before the grace window has passed. | Activation job, `ensureDispatched` status CAS | Model check S2 |
| I3 | A closed incident (resolved or cancelled) never changes again. | `stateMachine.ts` transition table, CAS on status | Model check S3, property test |
| I4 | Status only moves forward: Pending → Active → Acknowledged → En route → Resolved. | `stateMachine.ts` | Property test |
| I5 | A guardian who received an SOS alert is always told how it ended. The alert is never the last message. | `followUpIfClosed`, `closeInterruptedDispatches` | Model check S4, example tests in `stale-alert.test.ts` |
| I6 | Retrying an SOS any number of times creates exactly one incident. | Client-generated UUID, unique index `incident_one_open_per_user` | Property test (real API + DB) |
| I7 | Every guardian alert is delivered at least once while the incident is live, even across a restart. | Dispatch lease + recovery sweep | `dispatch.test.ts` |
| I8 | A client timestamp can't move an incident's start outside `[now − 15 min, now]`. | `clampTriggeredAt` | Property test |

## Privacy and access

| # | Invariant | Enforced by | Checked by |
|---|---|---|---|
| P1 | A user never sees another user's incidents or location history. | Ownership checks on every route | Property test (real API + DB) |
| P2 | Responders never see an incident during its grace window. | `responderVisible` check in `changeStatus`, socket room checks | `contracts.test.ts`, `o5-api.test.ts` |
| P3 | A guardian link never shows a location older than the share itself. | `publicRouter` trail bounds | `o5-api.test.ts` |
| P4 | A location point belongs to an incident only if it was recorded inside that incident's time span. | `incidentForPoint` | Property test |

## Phone

| # | Invariant | Enforced by | Checked by |
|---|---|---|---|
| M1 | The phone never shows an SOS as sent or active unless the server confirmed it. | `sosReducer` | Property test |
| M2 | A late or out-of-order server message never moves the phone's SOS status backwards. | `sosReducer` rank check | Property test |
| M3 | An SOS the server has confirmed can never be shown as "cancelled before sending". | `sosReducer` | Property test + regression test |
| M4 | The outbox always sends a queued SOS first, and never sends a cancel before its SOS. | `nextBatch` | Property test |
| M5 | Making room in the outbox never drops a recent SOS location point. | `planEviction` | Property test |
| M6 | Retry delays are bounded; a hostile `Retry-After` header can't stall SOS uploads. | `outboxBackoffDelay` | Property test |
| M7 | Live evidence that our server is reachable always overrides the OS's "no internet" guess. | `isKnownOffline` | Property test |

## Web

| # | Invariant | Enforced by | Checked by |
|---|---|---|---|
| W1 | However location points arrive (out of order, in batches, replayed after a reconnect), the map trail is the same time-ordered list without duplicates, capped at 2000 points. | `mergeTrail` | Property test |

## Rate limits

| # | Invariant | Enforced by | Checked by |
|---|---|---|---|
| R1 | Every route that changes data has its own rate limit. | `middleware/rateLimit.ts` | `rate-limit.test.ts` walks every router |
| R2 | SOS create and cancel are never blocked by the global API ceiling. | `apiLimiter` skip rule | `rate-limit.test.ts` |
| R3 | Users behind one carrier IP don't share a rate-limit bucket once signed in, and a forged token can't buy a fresh one. | `apiLimiter` key: verified user, else IP | `rate-limit.test.ts` |

## Counterexamples found

Writing these checks found three bugs and one missing safeguard. Each now has a fix and a test that failed before the fix.

1. **Stale SOS for guardians (I5).** The dispatcher checked that an incident was live, then sent the alert. If
   the user tapped "I'm safe" in between, guardians got "resolved" first and the SOS alert second, and nothing
   after it. The model check found the shortest sequence (SOS, grace ends, dispatcher checks, user is safe,
   alert sent). A second search found that a restart right after sending defeated a simple re-check, which is
   why recovery also handles closed incidents with an interrupted dispatch.
2. **Out-of-order SOS acknowledgement on the phone (M2).** With a cancel queued, a late reply to an earlier
   SOS request could move the phone's stored status backwards, for example from En route to Pending.
3. **"Cancelled before sending" after the server confirmed (M3).** The phone's state machine accepted a
   local-only cancel for an SOS the server already had. The SOS engine never sends that combination today, so
   this was hardening, not a live bug.
4. **Unsorted map trail (W1).** When a batch of points arrived out of order, `mergeTrail` appended it as-is
   on its fast path, and the map drew the path zig-zagging.

## The SOS lifecycle model

`apps/api/test/sos-model.test.ts` models one incident and one guardian with every actor that touches them: the
phone, the grace timer, the guardian dispatcher, the escalation job and a responder. Each actor's work is split
into atomic steps exactly where the code awaits (claim lease → check status → send → re-check → record), so the
search covers every interleaving the event loop, a slow Telegram call or a second process could produce. Status
changes call the real `transition()` from `stateMachine.ts`. One server restart can happen at any point.

The search visits all 477 reachable states and checks S1–S4 in each. It also runs the model of the code
before the fix and asserts that it does find the stale-SOS counterexample, so the test can't pass by accident.

**Limits of the model.** It covers one incident and one guardian. Telegram delivery itself is assumed to either
succeed or fail, not to reorder messages. The escalation job is modelled without a restart between its send and
its re-check; a restart in that few-millisecond window could still leave a guardian with a stale re-alert. The
guardian's live link shows that the SOS has ended in that case.

## Running the checks

```bash
npm test                          # API: includes the model check and property tests
npm test --prefix apps/web
cd apps/mobile && npx jest
```

When a property test fails, the output includes a `Counterexample` and a `seed`. To replay exactly that case, pass
the seed to `fc.assert(..., { seed, path })` as printed.
