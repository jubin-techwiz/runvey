# ADR-0009: One route permission table

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
Runvey has workspaces with four roles (owner, admin, editor, viewer) and instance roles (owner, admin, member). With a role check written inside each handler, the rule for any one route is hard to find and easy to forget. One missed check lets a viewer change tests, or an outsider read another team's credentials.

## Decision
- **One table, `ROUTE_LEVELS` in `auth/permissions.ts`,** gives every API route one level:
  - `public`: anyone, signed in or not;
  - `user`: any signed-in person, with no workspace involved;
  - `read`: viewer and up;
  - `write`: editor and up;
  - `manage`: admin and owner;
  - `instance`: instance admins.
- **One middleware, `authorize`,** checks the table before any route runs. For workspace levels it resolves the workspace, checks the caller's role there, and runs the rest of the request in that workspace's context (ADR-0006). Handlers don't repeat the check.
- **Unlisted routes fail closed.** A registered route missing from the table needs instance admin. A test walks the Express router and fails while any route is unlisted. A second test fails while any listed route is missing from the OpenAPI document. Routes that add-on modules or tests add through `createApp`'s `extend` declare their levels with `extraRouteLevels`.
- **Which workspace:** for routes under `/workspaces/:id`, the workspace in the path. Otherwise the `x-runvey-workspace` header, or the caller's personal workspace when there is no header.
- **Not a member, or no such workspace:** both get the same 403, "You don't have access to this workspace.", so a workspace id reveals nothing. Inside a workspace, another workspace's object id answers 404 (ADR-0006).
- **Access is checked on every request,** so removing a member or changing a role takes effect on their next request.
- **Workspace rules** live in `WorkspaceService`:
  - A workspace keeps at least one active owner.
  - Only owners grant, change or remove the owner role.
  - A personal workspace has no other members.
  - An archived workspace is read-only (409) until it is restored.
  - Only instance admins create team workspaces and invite new people.
  - Member changes to one workspace run one at a time, under a row lock.

## Alternatives considered
- **Checks in each handler:** the rules are scattered, and nothing catches a forgotten check.
- **Decorators or per-route middleware arguments:** closer to the code, but a forgotten one still fails open. The table plus the router walk fails closed.
- **A policy engine (OPA, Cedar):** more expressive than four roles need. Custom roles are a paid feature (ADR-0004) and can replace `roleAllows` later without touching the routes.

## Consequences
- A new route needs a table row and an OpenAPI path before its tests pass. That is deliberate friction.
- Rules that depend on the object (only the creator may cancel a run) still belong in services. The table sets the floor.
- An instance admin has no implicit access to team workspaces they aren't in. Recovering a workspace whose only owner left needs an admin tool, which is not built yet.
