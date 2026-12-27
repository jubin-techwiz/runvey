# Hygiene checks

Two checks stop things that must never reach the repository: secrets, and banned terms (names, hostnames and addresses that must not appear in Runvey). Both run before every commit, and again in CI over the whole history.

## Set up once per machine

1. Install gitleaks: `brew install gitleaks` (or a release binary from the gitleaks project).
2. Create the banned-terms list at `~/.config/runvey/banned-terms.txt`, one term per line; lines starting with `#` are comments. The list is never committed: keeping it out of the repository is the point. Ask a maintainer for its contents.
3. Run `pnpm install`. It installs the git hooks through lefthook.

## What runs when

| When | Check |
|---|---|
| `git commit` (pre-commit) | `node scripts/check-banned-terms.mjs --staged` and `gitleaks git --pre-commit --staged` |
| `git commit` (commit-msg) | `node scripts/check-banned-terms.mjs --message-file <msg>` |
| CI, every pull request and push to `main` | the banned-terms check over every tracked file and every commit message in the history, and gitleaks over the full history. See [ci.md](ci.md). |

The banned-terms check prints the file, the line and a masked term (`a***`), never the term itself.

## Where the list comes from

- Locally: `RUNVEY_BANNED_TERMS` (newline-separated) if set, otherwise the file at `RUNVEY_BANNED_TERMS_FILE`, defaulting to `~/.config/runvey/banned-terms.txt`. With no list, the check warns and passes.
- In CI: the repository secret `RUNVEY_BANNED_TERMS`. With `CI=true` and no list, the check fails (exit 2), so CI can never pass by accident.
