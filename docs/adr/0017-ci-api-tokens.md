# ADR-0017: CI API tokens: a token opens only `/api/ci`, is stored as a hash, and has a scope

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-31 |

## Context
A CI pipeline starts a run, waits for it and reads the result, with no person and no browser. It needs a credential that lives in the CI system's secret store, and four forces shape it:

- **CI secrets leak.** Build logs, forks, misconfigured runners and third-party actions see them.
- **A token acts for the workspace, not a person.** The person who created it may leave, and it must keep working until someone revokes it.
- **Guessing must be pointless and noisy.** A public instance receives random tokens.
- **Revoking must be immediate.** "Stop working at once" means the next request, not after a cache expires.

## Decision
- **The token.** `rv_pat_` followed by 43 URL-safe characters (256 random bits), shown once when it is created. Only its SHA-256 is stored, with the first 12 characters as a `prefix` to recognise it in the list. A lost token can't be shown again: revoke it and create another.
- **Where it works.** A bearer token is accepted only on `/api/ci/*` (start a run, wait for it, its JUnit, cancel it, list what can run). It can't read environments or credentials, change settings or create more tokens; everywhere else it is refused.
- **Scopes.** `read` reads runs and results; `run` also starts and cancels them. A run on a protected environment also needs the token to have been created with "Allow production".
- **Who manages them.** Workspace owners and admins create and revoke tokens; others see the list by prefix only. The audit log records both.
- **Expiry.** 30, 90 (the default) or 365 days, or never, which must be chosen. A token stops working when it is revoked or expired, or its workspace is archived. Every request is checked against the database, with no caching window. `last_used_at` is written at most once a minute.
- **The failure throttle.** After 20 invalid tokens from one address in 5 minutes, that address gets 429 with `Retry-After`. A valid token is never held back.
- **The script.** `scripts/runvey-ci.sh` (also served at `/api/ci/runvey-ci.sh`) reads the token from `RUNVEY_TOKEN` and passes it to curl in a header file, never on a command line. It exits 0 when the run passed, 1 when tests failed, 2 when it couldn't run, and 3 when it gave up waiting.

## Alternatives considered
- **Personal access tokens acting as their creator.** They break when the person leaves and carry everything that person can do, settings included.
- **Storing tokens encrypted, so they can be shown again.** Any key that can decrypt them is a key to every pipeline. A hash is enough to check a token, and a random 256-bit token doesn't need a slow hash.
- **A token valid on the whole API with read-only permissions.** One forgotten route would expose credentials. Opening one prefix is easier to get right and to review.

## Consequences
- A pipeline needs the token in its secret store and nothing else; the snippets on Automation → CI show where it goes for a shell, GitHub Actions and GitLab CI.
- Revoking a token stops every pipeline that uses it at its next request, which is the point, and also why each token should be named after where it is used.
