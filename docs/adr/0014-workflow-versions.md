# ADR-0014: Workflow versions: a snapshot per content change, restore as a new version

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-31 |

## Context
A workflow changes often, now that it can be edited on a canvas as well as in a list. A change can break a run that passed yesterday, and the person needs to see what changed, by whom, and get the old one back. Three forces shape how history is kept:

- **A save must not lose history, even when two people save at once.** The editor already refuses a stale save (412, `expectedUpdatedAt`). History must stay correct under the same race.
- **Most saves change something, but not all.** Saving with nothing changed, or changing a setting back, shouldn't fill the history with copies.
- **History mustn't grow without end.** A workflow saved many times a day for a year would otherwise hold thousands of copies.

## Decision
- **A version is a full snapshot of the workflow's content:** name, description, tags, environment, variables and steps. It's numbered from 1 and written **in the same transaction** as the save, so the workflow and its newest version never disagree.
  - `(workflow_id, version)` is unique, so two saves at the same moment get distinct numbers or one fails. It never overwrites the other.
  - A save whose content is the same as the current version writes no new version.
- **Each version records its provenance:** `via` is `created`, `edited` or `restored`, plus who saved it, when, and a one-line summary of what changed (such as `Changed step 2 "Get the pet"`). Versions saved before history existed show "Before history was kept". Imports and API or MCP edits add their own `via` values when those features arrive (M4, M5).
- **Retention.** The newest `RUNVEY_WORKFLOW_VERSIONS` versions are kept (default 50, at most 1000). The current version is never trimmed. Asking for a trimmed version answers 404 `That version is no longer kept.`
- **Restore writes the old snapshot as a new version** (`via: restored`). History only grows, so a restore can itself be undone by restoring the version before it. A restore checks `expectedUpdatedAt` like a save.
- **Comparing** is done in the web app: a read-only diff of the two snapshots as JSON with keys sorted at every level, so only real changes show.

## Alternatives considered
- **Store diffs instead of snapshots.** Smaller, but reading an old version means replaying every diff since, and one bad diff breaks every version after it. A workflow is small, so full snapshots cost little.
- **Restore by moving the "current" pointer back.** No new row, but later versions would then sit "after" the current one, and saving from there would either fork history or delete them.
- **Keep every version forever.** Simplest, but storage grows without limit for no benefit most people would notice; a limit that can be raised covers the rare need.
- **Event sourcing for workflows.** Every edit as an event, the workflow as their fold. Far more machinery than needed to answer "what did it look like then?"

## Consequences
- A file a request sends is uploaded once and referred to by id. The sweep that deletes unused files looks in every kept version, so restoring an old version still sends its file.
- A version's size is the workflow's size; with the default limit, history costs at most 50 copies per workflow.
- Changing `RUNVEY_WORKFLOW_VERSIONS` takes effect at a workflow's next save; lowering it trims then, not at once.
- Provenance is only as good as what callers report: a new way of changing workflows must set its own `via`.
