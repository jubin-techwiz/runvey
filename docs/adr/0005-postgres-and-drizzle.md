# ADR-0005: Postgres through Drizzle, with PGlite for tests

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
From M1 Runvey stores accounts, workspaces, environments and imported APIs. A self-hosted tool needs one database that teams already know how to run, back up and monitor. Tests need a real SQL engine that starts in milliseconds and runs without Docker.

## Decision
- **Postgres 16 or newer** is the only supported production database. `DATABASE_URL` must be `postgres://` or `postgresql://`.
- **Drizzle ORM** defines the schema in TypeScript (`apps/server/src/db/schema`). `drizzle-kit generate` writes SQL migrations to `apps/server/drizzle/`, and they are committed and reviewed like code.
- **Migrations run on start**, before the server accepts requests, and only move forward. Operators back up before upgrading (see docs/deployment/docker.md).
- **Tests run on PGlite** (Postgres compiled to WebAssembly, in memory) by default, and CI runs the server suite a second time against Postgres 16, the oldest supported version. `DATABASE_URL=pglite:…` also lets someone try Runvey without a database server, with a warning that it is not for real data.
- Schema rules: ids are text UUIDs, times are `timestamptz`, and status-like values are `text` validated by Zod instead of `CREATE TYPE` enums, which keeps migrations simple to change.
- `/api/ready` reports whether the database answers; `/api/health` stays a liveness check.

## Alternatives considered
- **SQLite as well as Postgres:** cheaper to start, but two SQL dialects double the testing and block Postgres features (JSONB queries, full-text search) we expect to use.
- **Prisma:** mature, but its generated client and separate engine add weight to the image, and its migration flow is harder to review as plain SQL.
- **Hand-written SQL:** no type safety between schema and code.

## Consequences
- Every operator runs Postgres. The Compose file ships one, and the docs cover backup and restore.
- Schema changes are a two-step change: edit the schema, then generate and commit the migration. CI fails if they disagree: it regenerates migrations and fails on any new file.
- PGlite and Postgres can differ in rare edge cases; the second CI run on real Postgres catches them.
