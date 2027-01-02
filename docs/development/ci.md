# Continuous integration

Every pull request and every push to `main` runs the **CI** workflow (`.github/workflows/ci.yml`). Its jobs run in parallel:

| Job | What it checks |
|---|---|
| Hygiene | Banned terms in every tracked file, every commit message and every author and committer name and email. On pull requests, the [DCO](#dco-sign-off) sign-off on every commit. Then gitleaks over the full git history. The gitleaks binary is a pinned version, verified against its published SHA-256 before it runs. |
| Lint, types, tests, build | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`. |
| End-to-end and accessibility | `pnpm e2e`: Playwright in desktop and phone-width Chromium, with axe WCAG 2.2 AA checks on every page in light and dark. If it fails, the HTML report and traces are uploaded as the `playwright-report` artifact for 7 days. |
| Container image | Builds the image for `linux/amd64` and `linux/arm64` without pushing it, then loads the amd64 image and runs `scripts/smoke-image.sh` on it. |
| CI OK | Passes only when every job above succeeded. |

Three more workflows run alongside it:

- **Nightly** (`nightly.yml`) runs at 03:17 UTC and on demand. It runs `pnpm e2e --project=nightly`: real-time checks that are too slow for pull requests, such as a schedule firing on its own clock and alerting once. Run it locally with the same command.

- **CodeQL** (`codeql.yml`) scans the JavaScript and TypeScript code with the `security-extended` queries, on every pull request, on pushes to `main` and every Monday.
- **Release Please** (`release-please.yml`) runs on pushes to `main`. It keeps a release pull request open that bumps the version and updates `CHANGELOG.md` from the Conventional Commit messages. Merging that pull request tags the release. All four `package.json` files share one version.

Dependabot (`.github/dependabot.yml`) opens weekly grouped updates for npm packages, GitHub Actions and the Docker base image.

## The CI OK rule

`CI OK` is the only status that decides a merge. A pull request merges only when `CI OK` is green on its latest commit. Red, pending or missing means do not merge. A skipped or cancelled job counts as a failure, so `CI OK` cannot go green with a job missing.

When you add a job, add it to the `needs:` list of `CI OK`. If you don't, the new job can fail without blocking a merge.

## Secret: `RUNVEY_BANNED_TERMS`

The banned-terms check reads its list from the repository secret `RUNVEY_BANNED_TERMS`: newline-separated, the same format as the local file described in [hygiene.md](hygiene.md).

- Set it in **Settings → Secrets and variables → Actions**.
- Set it again in **Settings → Secrets and variables → Dependabot**. Dependabot's pull requests can only read Dependabot secrets, so without it every Dependabot pull request fails Hygiene.
- With `CI=true` and an empty list the check exits 2, so a missing secret fails CI instead of passing silently.
- Pull requests from forks get no secrets, so the banned-terms step is skipped for them. gitleaks and the DCO check still run. The check exists to protect the maintainers' own commits, and those always come from branches in this repository. Before merging a fork's pull request, a maintainer runs `node scripts/check-banned-terms.mjs` locally on its branch. `main` is checked again on every push.

## DCO sign-off

Runvey uses the Developer Certificate of Origin instead of a contributor licence agreement (see CONTRIBUTING.md). On every pull request, `scripts/check-dco.mjs` checks that each non-merge commit has a `Signed-off-by:` line with the commit author's own email, which is what `git commit -s` adds. To fix a branch that fails it:

```sh
git rebase --signoff origin/main
git push --force-with-lease
```

## Secret: `RELEASE_PLEASE_TOKEN`

GitHub does not start workflows for pull requests opened with the default `GITHUB_TOKEN`. Without this secret, the release pull request gets no CI run and so can never show `CI OK`.

- Create a fine-grained personal access token, or a GitHub App installation token, for this repository only, with **Contents: read and write** and **Pull requests: read and write** (Metadata: read is added for you). Nothing else: not Workflows, Actions or Administration. Give it an expiry date and rotate it before then. Store it as the Actions secret `RELEASE_PLEASE_TOKEN`.
- Leave **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests** off. The token doesn't need it, and turning it on lets every workflow's `GITHUB_TOKEN` open pull requests.
- Release commits carry a `Signed-off-by` line (`signoff` in `release-please-config.json`), so they pass the DCO check. Release Please writes `.release-please-manifest.json` in its own format, so Biome doesn't check that file.
- Without the secret, the workflow falls back to `GITHUB_TOKEN` and fails with "GitHub Actions is not permitted to create or approve pull requests".

## Supply-chain rules for workflows

- Pin every action to a full commit SHA, with the version in a comment: `uses: actions/checkout@<sha> # v7.0.1`. Dependabot keeps the pins current.
- Workflows default to `permissions: contents: read`. A job that needs more asks for it on its own (CodeQL: `security-events: write`; Release Please: `contents: write`, `pull-requests: write`).
- Checkouts use `persist-credentials: false`, so later steps can't reuse the token.
- A new run on the same branch cancels the older one.

Run `actionlint` (`brew install actionlint`) before you push a workflow change. It must report nothing.

## Running the same checks locally

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm e2e
node scripts/check-banned-terms.mjs && gitleaks git --redact
docker build -t runvey:dev . && scripts/smoke-image.sh runvey:dev
```
