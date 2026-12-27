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

Hooks installed by `pnpm install` check every commit for secrets and banned terms; see [docs/development/hygiene.md](docs/development/hygiene.md).

## Decisions

A change to architecture, a new dependency category or a new top-level navigation item needs an ADR in [docs/adr](docs/adr/README.md).
