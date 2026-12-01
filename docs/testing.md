# Testing

Three apps, three test runners. All of them run in CI on every pull request.

| App | Runner | Command | Needs |
|---|---|---|---|
| API | Vitest + Supertest | `npm test` | Postgres running (`npm run db:up`) |
| Web | Vitest + Testing Library (jsdom) | `npm test --prefix apps/web` | nothing |
| Mobile | Jest (`jest-expo`) | `npm test --prefix apps/mobile` | nothing |
| Types | `tsc --noEmit` | `npm run typecheck` and `npm run typecheck --prefix apps/mobile` | nothing |

## API tests and the database

API tests run against a separate database, `<your dev database>_test` (or `TEST_DATABASE_URL`). It is created and
migrated once per run by `apps/api/test/setup/globalSetup.ts` and truncated at the start, so tests never touch your
development data. Test files run one at a time because they share that database and its background jobs.

Telegram is always mocked in tests (`vi.mock("../src/modules/notify/telegram.js")`); no test may send a real message.

## Kinds of tests

**Example tests** check one scenario: an endpoint's response, a component's output.

**Property tests** ([fast-check](https://fast-check.dev)) state a rule and let the library generate hundreds of
inputs to break it. When one fails, the output shows a shrunk `Counterexample` and a `seed`; pass both to
`fc.assert(..., { seed, path })` to replay it. Each property names the bug it guards against. They live in:

- `apps/api/test/properties.test.ts`
- `apps/mobile/src/properties.test.ts`
- `apps/web/src/lib/trail.properties.test.ts`

**The model check** (`apps/api/test/sos-model.test.ts`) explores every reachable state of the SOS lifecycle with all
concurrent actors and checks the safety properties in each. See [invariants](invariants.md#the-sos-lifecycle-model).

**Structural tests** check the code base itself, for example that every route that changes data has a rate limit
(`apps/api/test/rate-limit.test.ts`).

## Writing a test for a bug fix

1. Write a test that fails because of the bug. Run it and watch it fail.
2. If the bug breaks a general rule (ordering, ownership, idempotency, a bound), make it a property test and add
   the rule to [invariants](invariants.md). Otherwise an example test is fine.
3. Fix the bug. The test passes; the rest of the suite still passes.

## Manual checks

Some things only a real device shows: background location with the screen off, battery-saver behaviour on Xiaomi
phones, SMS fallback without data. Before a release, run through [the release checklist](android-release.md#checking-a-build-before-publishing)
on a physical phone.

To exercise the dashboard without a phone:

```bash
npm run dev                  # terminal 1
npm run simulate:incident    # terminal 2: a fake SOS that moves every 3 s; Ctrl+C cancels it
```
