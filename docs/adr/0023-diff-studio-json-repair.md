# ADR-0023: Diff Studio compares in the browser and repairs JSON locally; AI repair is deferred

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2027-01-02 |

## Context
Comparing two responses is a daily task: one from a passing run and one from a failing run, or two environments. Responses often arrive as near-JSON copied from logs (single quotes, trailing commas, comments). JSON numbers larger than 2^53 lose precision in `JSON.parse`, which would show false differences.

## Decision
- **Monaco's diff editor**, both sides editable, in three modes: **Text**; **JSON** (both sides parsed and pretty-printed the same way, with **Ignore key order**); **Structural** (a list of added, removed and changed JSONPaths).
- **A lossless JSON parser** written for Runvey keeps numbers as written, so `12345678901234567890` compares as itself.
- **Repair with `jsonrepair`, locally.** Runvey lists each problem it fixed; nothing changes until **Apply**. Text that isn't JSON-like is refused: "This doesn't look like JSON."
- **Compare…** on a run step opens Diff Studio with that response on the left.
- **AI repair is deferred.** Local repair covers the common cases, costs nothing and sends nothing.

## Alternatives considered
- **AI repair first.** Handles stranger input, but sends test data to a provider for a task a library does well, and costs tokens.
- **A text-only diff.** Whitespace and key order would drown the real changes.

## Consequences
- One new web dependency (`jsonrepair`), pinned exactly.
- If local repair proves too weak in practice, an AI fallback can be added through `runAi()` as its own feature.
