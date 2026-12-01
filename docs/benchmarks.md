# Benchmarks

Numbers measured on a development laptop (Apple Silicon, Node 24, Postgres 16 in Docker) against a local API.
They show where time goes, not what a production server on a free plan will do. Re-run them after changes that
touch a hot path, and update this page.

## API latency

20 concurrent clients, 1000 requests per endpoint, a different client IP per request so rate limits don't
interfere. Script: [`scripts/bench-api.mjs`](../scripts/bench-api.mjs).

| Endpoint | p50 | p95 | p99 | Throughput |
|---|---|---|---|---|
| `GET /api/health` (includes a DB round trip) | 1.9 ms | 3.9 ms | 5.4 ms | 9,100 req/s |
| `GET /api/public/track/:token` (guardian page) | 6.3 ms | 8.5 ms | 12.0 ms | 3,060 req/s |
| `POST /api/locations` (batch of 20 points) | 10.5 ms | 13.8 ms | 17.5 ms | 1,850 req/s |
| `GET /api/auth/me` (JWT check + DB read) | 3.4 ms | 5.2 ms | 5.9 ms | 5,430 req/s |

Every request is a few milliseconds of work, mostly one or two Postgres queries. On the free hosting plan the real
latency is dominated by the network and by Render's cold start (up to about a minute after 15 minutes idle), not by
the API. A keep-alive ping (see [deployment](deployment.md)) is the single most effective speed-up there.

## Guardian page: time to the first location

A guardian opens the live link on a phone, often over mobile data. What matters is how soon the page asks the server
where the person is. Measured in Chromium against the production build served by the API, cache warm.

| | Location request starts | Location answer arrives |
|---|---|---|
| Before | 432 ms | 444 ms |
| After | 15 ms | 21 ms |

**What changed.** The request used to wait for two things: MapLibre's ~1 MB script, which the page started loading
straight away and which blocks the main thread while it is evaluated, and React's reveal of the lazy route, which
React holds back for up to ~300 ms to batch updates. Now the entry script starts the request as soon as it sees a
`/t/:token` URL ([`earlyTrack.ts`](../apps/web/src/lib/earlyTrack.ts)), and the map mounts only after the first
answer. The map still appears; it just no longer stands between the guardian and the location.

On a slow connection the gap is larger than these local numbers, because the old path also waited for the
273 kB (compressed) map download.

## Page weight

Compressed transfer sizes of the production build.

| Asset | Size | Loaded by |
|---|---|---|
| React + router | 80 kB | every page |
| App shell + CSS | 16 kB | every page |
| MapLibre | 273 kB + 139 kB worker | dashboard, incident room, guardian page (after the first location) |
| Socket.io client | 13 kB | pages with live updates, after the first answer |
| Fonts (Latin subsets) | 105 kB | every page; other subsets load only if a page uses those characters |

The login page loads neither MapLibre nor Socket.io.
