# ADR-0001: A pnpm monorepo, with request and response types defined once in `packages/contracts`

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
Runvey has a Node server and a React web app that exchange JSON. When each side declares its own copy of the shapes, the copies drift, and the drift shows up as runtime bugs.

## Decision
- One repository with pnpm workspaces: `apps/server`, `apps/web` and `packages/contracts`.
- `packages/contracts` holds the Zod schemas for every request and response. It is the single source of those types.
- The server validates input with these schemas, and generates an OpenAPI 3.1 document from them, served at `/api/openapi.json`.
- The web app imports types and schemas from `@runvey/contracts`. It never hand-writes an API type.

## Alternatives considered
- **Separate repositories for server and web.** Rejected: every API change would need two coordinated releases.
- **Write the OpenAPI document by hand and generate types from it.** Rejected: the schemas would be described twice, once in YAML and once in validation code.

## Consequences
- An API change is one pull request that updates the schema, the server and the web app together.
- The OpenAPI document is always current, so integrators and the CI client can rely on it.
- `packages/contracts` must stay free of server-only or browser-only code.
