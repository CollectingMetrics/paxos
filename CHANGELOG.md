# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com), and versions follow
[Semantic Versioning](https://semver.org).

## [1.0.0] - 2026-12-01

First open-source release.

### Security

- Rate limits on every route that changes data, a global API ceiling counted per signed-in user (so phones sharing
  a carrier IP don't block each other), and limits on Socket.io connections and events. SOS and its cancel are never
  blocked by the global ceiling.
- The API verifies the database's TLS certificate when `DATABASE_CA_CERT` is set.
- Dependency updates: no known high or critical advisories in the API or web runtime dependencies.

### Fixed

- A guardian could be left with an SOS alert as the last message after the person had already marked themselves
  safe, if "I'm safe" arrived while the alert was being sent, including across a server restart.
- On the phone, a late reply from the server could move a queued cancel's status backwards, and a server-confirmed
  SOS could be marked "cancelled before sending".
- The map trail could zig-zag when a batch of location points arrived out of order.

### Changed

- The guardian live page asks for the location before loading the map, so the location arrives about 20× sooner.
- Removed dead code and unused dependencies.

### Added

- `/api/health` reports why Telegram isn't working (`telegramIssue`), and `npm run telegram:check` validates a
  bot token before it goes into production. See [changing the Telegram bot](docs/deployment.md#changing-the-telegram-bot).
- Property tests for every past bug fix, an exhaustive model check of the SOS lifecycle, and a written list of
  [invariants](docs/invariants.md).
- Contributor documentation, CI, issue and pull request templates.
