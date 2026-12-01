# ADR-001: Modular monolith on Node + Postgres (supersedes original ADR 0001/0002 and the spec's Go/NATS/Envoy/Timescale stack)

**Status:** accepted · **Date:** 2026-10-07

## Context
The original documents specify three conflicting stacks, sized for 100k concurrent users. The team has 4 students, one semester, and needs a deployable system. The backend already started with Express 5, Socket.io 4, Prisma 7 and ioredis.

## Decision
One Node 22 process (Express 5 + Socket.io 4 + Prisma 7 + in-process scheduler) and one managed PostgreSQL 16. No Envoy, NATS, Redis, or TimescaleDB in the MVP.

## Consequences
- ✅ One deployable unit, and every state change is durable. Restarts are safe because timers live in the DB.
- ✅ Matches the existing `package.json`.
- ⚠️ Prisma 7 requires ESM (`"type":"module"`), `prisma.config.ts`, the `prisma-client` generator with `output`, and `@prisma/adapter-pg`. Older tutorials don't apply.
- ⚠️ Horizontal scaling needs sticky sessions and the Socket.io Redis adapter. This is documented as future scope.
