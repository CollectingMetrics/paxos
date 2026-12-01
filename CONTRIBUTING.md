# Contributing to SafeTrack

Thanks for helping. SafeTrack is safety software: a bug can mean an alert that doesn't arrive. That shapes most of
the rules below.

## Getting set up

Follow [getting started](docs/getting-started.md). In short: Node 24, Docker, `npm run setup`, `npm run dev`. The
Android app also needs JDK 17 and the Android SDK.

## Finding something to work on

- Issues labelled **good first issue** are small and well described.
- For anything bigger than a bug fix, open an issue first and describe what you want to change and why. It saves you
  from building something that can't be merged.
- Security problems never go in a public issue. See [SECURITY.md](SECURITY.md).

## How the code is organised

| Area | Where | Notes |
|---|---|---|
| HTTP routes | `apps/api/src/modules/<area>/*.routes.ts` | One router per area: auth, guardians, incidents, tracking, responder |
| Business rules | `apps/api/src/modules/<area>/service.ts` | Incident status changes only go through `changeStatus` |
| SOS state machine | `apps/api/src/modules/incidents/stateMachine.ts` | Pure; every transition is in one table |
| Background jobs | `apps/api/src/modules/incidents/jobs.ts` | Grace timer, dispatch recovery, retries, escalation, retention |
| Wire contracts | `apps/api/src/contracts.ts` | The source of truth; `apps/web/src/lib/types.ts` and `apps/mobile/src/api/types.ts` mirror it |
| Database schema | `apps/api/prisma/schema.prisma` | Plus migrations in `prisma/migrations` |
| Web pages | `apps/web/src/pages` | Dashboard, incident room, guardian page, login |
| Phone screens | `apps/mobile/app` | Expo Router; one file per screen |
| Phone logic | `apps/mobile/src` | Screens never call `fetch`, GPS or SQLite directly; they go through these modules |

[Architecture](docs/architecture.md) explains how they work together, and [invariants](docs/invariants.md) lists the
rules no change may break.

## Rules

1. **An SOS never waits.** Not for GPS, the network, the server, a permission prompt or a login. If a change could
   delay or block an SOS or "Call 112", it needs a very good reason and a test.
2. **Validate every input** at the API boundary with zod (`middleware/validate.ts`), and **check ownership and role**
   on every route. A user must never see another user's data.
3. **Every route that changes data has a rate limit.** A test enforces this.
4. **Incident status changes only through the state machine**, and each change writes an `IncidentEvent`.
5. **Never log secrets or personal data:** tokens, passwords, phone numbers or precise coordinates.
6. **Never commit secrets.** `.env` files, keystores and APKs are git-ignored; keep it that way.
7. **Mobile:** add packages with `npx expo install <package>` so versions match the Expo SDK. All user-facing text
   lives in `src/i18n/strings.en.ts`, and all colours and sizes in `src/theme`.
8. **Database:** never edit a migration that has been applied; add a new one. Keep the partial index
   `incident_one_open_per_user` (see [deployment](docs/deployment.md#migrations)).

## Making a change

1. Fork the repository and create a branch from `main`.
2. Write a test that fails without your change. For a bug that breaks a general rule, a property test is best; see
   [testing](docs/testing.md).
3. Make the change. Keep it focused: one pull request, one purpose.
4. Run the checks:

   ```bash
   npm run typecheck && npm run typecheck --prefix apps/mobile
   npm test && npm test --prefix apps/web && npm test --prefix apps/mobile
   ```

5. Update the docs if behaviour, an endpoint, a setting or a command changed.
6. Open a pull request and fill in the template.

### Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org): `fix(api): …`, `feat(mobile): …`, `docs: …`,
`test: …`, `refactor(web): …`. Say what changed and why in the body; the diff already shows how.

## Reviews and merging

A maintainer reviews every pull request. CI must pass. `main` deploys to production automatically, so it must
always be releasable; anything unfinished stays behind a branch.

## Code of conduct

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).
