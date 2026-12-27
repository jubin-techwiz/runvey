# ADR-0006: Workspace isolation fails closed in the data layer

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
Several teams can share one Runvey instance, each in its own workspace. One missed `where workspace_id = …` would show one team another team's APIs, environments or secrets. A rule that each route must remember is a rule that one route will forget.

## Decision
- The current workspace lives in a **request context** (Node's `AsyncLocalStorage`), set once per request after the caller's membership is checked.
- Workspace-owned tables are read and written **only through repositories** that extend `WorkspaceRepository`. Every query it builds is filtered by the context's workspace, and every insert is stamped with it. With no context, it **throws** (`MissingContextError`) instead of returning every workspace's rows.
- Code that must see every workspace (start-up maintenance, finding due schedules) wraps itself in `asSystem(reason)`, which is easy to find in review. Workspace repositories still refuse to run there.
- **An architecture test** fails when any file outside `src/db/` and `src/repositories/` imports the table definitions.
- An id from another workspace is **not found** (404), never forbidden (403), so ids don't reveal that something exists.

## Alternatives considered
- **Postgres row-level security:** strong, but needs a database role per request or session variables on pooled connections, and PGlite tests would not exercise it. Kept as a possible second layer.
- **A database or schema per workspace:** strong isolation, but migrations and cross-workspace admin views multiply with every team.
- **Checks in each route:** the failure mode this ADR exists to prevent.

## Consequences
- Services never pass a workspace id around, so they can't pass the wrong one.
- Fire-and-forget work started by a request keeps its workspace; work started from I/O callbacks must re-enter the context explicitly.
- Instance-level tables (users, sessions, workspaces themselves) are not workspace-owned and have their own repositories with explicit rules.
