# Security policy

SafeTrack handles live locations of people who may be in danger. We take reports seriously and will work with you
to fix problems before they are made public.

## Reporting a vulnerability

**Please don't open a public issue.** Use GitHub's private reporting instead: on the repository page, open the
**Security** tab and choose **Report a vulnerability**. Only the maintainers can see the report.

Include what you found, how to reproduce it, and what an attacker could do with it. You don't need a working
exploit.

What to expect:

- an acknowledgement within 5 days;
- an assessment and a plan within 14 days;
- a fix as soon as we can, with credit in the release notes unless you prefer otherwise.

Please give us a reasonable chance to fix the problem before talking about it publicly, and don't access, change
or delete other people's data while testing. Test against your own local copy (see
[getting started](docs/getting-started.md)), not a deployment you don't run.

## Supported versions

Only the latest release and the `main` branch receive security fixes.

## How SafeTrack protects data

| Area | Protection |
|---|---|
| Passwords | bcrypt (cost 12); common passwords refused; timing-safe login for unknown accounts |
| Login | Per account + IP lockout, a per-account ceiling across IPs, stricter limits for responder accounts |
| Sessions | JWT; web uses an HttpOnly, Secure, SameSite=Strict cookie plus a CSRF header; phone uses Android Keystore-backed storage; tokens are revoked on logout |
| Access control | Ownership and role checked on every route and on every realtime room |
| Guardian links | Random, stored only as SHA-256 hashes, single-use (Telegram) or expiring (live page) |
| Transport | HTTPS only in release builds; TLS to the database, verified when `DATABASE_CA_CERT` is set |
| Abuse | Rate limits on every route that changes data, a global API ceiling, Socket.io connection and event limits |
| Headers | Helmet with a strict Content Security Policy; CORS limited to the app's own origin |
| Logs | Tokens, passwords, phone numbers and Telegram chat IDs are never logged |
| Retention | Location points not tied to an SOS are deleted after 30 days; account deletion removes everything tied to the account |
| Android | Release builds signed with a private key; backup and device transfer disabled; cleartext HTTP disabled |

## Known limitations

- **Single instance.** Rate limits and the login guard are in memory, which is correct for the one-instance
  deployment the project ships. More instances need a shared store such as Redis.
- **Offline queue at rest.** Unsent location points on the phone are stored unencrypted until they are sent
  (at most 48 hours). Reading them needs root or forensic access to the device.
- **Coerced cancel.** Ending an active SOS takes one confirmed tap and no PIN, so a cancel forced by an attacker
  can't be told apart from a real one. This was chosen for simplicity under stress.
- **Expo dependencies.** Some advisories in Expo's build tooling and `expo-router` can only be fixed by upgrading to
  Expo SDK 58. They affect the developer toolchain and in-app URL parsing, not the server.
