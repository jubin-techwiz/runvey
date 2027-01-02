---
id: workflow-history
title: Workflow history
summary: Compare a workflow with its earlier versions and restore one.
collection: workflows
type: how-to
order: 3
keywords: [history, version, restore, undo, compare versions, diff, rollback]
related: [workflows]
---
Each save that changes a workflow is kept as a numbered version, with who saved it and when.

## Compare a version

Open the workflow's **History** tab and pick a version. **What changed** compares it with the current version, read-only.

## Restore a version

Pick the version and choose **Restore this version**. It becomes a new version, so nothing is lost; the editor shows it at once.

## How long versions are kept

The newest versions are kept (50 unless the instance admin changed it), and the current one is never removed. Changes from before history was kept aren't shown.

## What isn't possible

- Test cases and suites don't keep a history; only workflows do.
