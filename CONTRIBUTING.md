# Contributing to Runvey

Thanks for helping. This page covers how changes are made and checked.

## Sign your commits (DCO)

Runvey uses the [Developer Certificate of Origin](https://developercertificate.org/). Every commit needs a sign-off line, which `git commit -s` adds:

```
Signed-off-by: Your Name <you@example.com>
```

There is no CLA.

## Commit messages and branches

- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `feat(web): …`, `fix(server): …`, `docs: …`.
- Branches are named `{type}/{scope}/{description}`, for example `feat/web/command-palette`.
- Open a pull request against `main`. A pull request merges only when the `CI OK` check is green.
- A user-visible change updates its help article in the same pull request. See [the help articles' guide](apps/server/help/README.md).

## Local checks

Use Node 24 and the pnpm version pinned in `package.json` (`corepack enable` picks it up).

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm e2e
```

`pnpm test` runs the server's database tests on embedded PGlite. Set `TEST_DATABASE_URL` to an empty Postgres database to run them on Postgres, as CI does. `pnpm e2e` builds Runvey and starts it on port 4100. It uses an in-memory database unless `E2E_DATABASE_URL` names an empty Postgres database.

Hooks installed by `pnpm install` check every commit for secrets and banned terms; see [docs/development/hygiene.md](docs/development/hygiene.md).

## Run from source

The server needs a database. Start Postgres, then the server and the web app:

```bash
docker run -d --name runvey-dev-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=runvey -e POSTGRES_PASSWORD=runvey -e POSTGRES_DB=runvey postgres:18-alpine
cp apps/server/.env.example apps/server/.env   # DATABASE_URL points at that database
pnpm --filter @runvey/server dev               # API on http://localhost:4000
pnpm --filter @runvey/web dev                  # web app on http://localhost:5173
```

Until the owner account exists, the server log prints a line ending in `Setup code: …`. Open <http://localhost:5173> and enter that code. To try Runvey without Postgres, set `DATABASE_URL=pglite:memory` in `apps/server/.env`; everything is lost when the server stops.

## Decisions

A change to architecture, a new dependency category or a new top-level navigation item needs an ADR in [docs/adr](docs/adr/README.md).
