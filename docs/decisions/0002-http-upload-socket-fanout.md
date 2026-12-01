# ADR-002: Phone uploads over HTTPS; Socket.io only for server → viewers

**Status:** accepted · **Date:** 2026-10-07 · supersedes original ADR 0001 (WSS/MQTT telemetry) and the dual-stream part of ADR 0003

## Context
A background socket survives only while the OS keeps the app running. iOS pauses location for stationary users and can terminate the app, Android OEM battery savers kill services, and users swipe apps away. The background location task, by contrast, is re-invoked by the OS for each fix and can make a short HTTPS request. The original "live vs. replay" classification compared server and phone clocks, which is unreliable.

## Decision
- The phone sends `POST /api/locations` in batches, with phone-generated point UUIDs (idempotent), from the background task and an offline outbox.
- The live position updates only when `recordedAt` is newer than the stored value. History stores every point.
- Socket.io carries server → dashboard / guardian page / foreground app events. Clients never mutate state over the socket.

## Consequences
- ✅ Tracking survives app restarts and dead zones, with no clock-skew bugs.
- ⚠️ ~300–800 bytes of HTTP overhead per batch. That's irrelevant at our scale, and batching reduces it further.
