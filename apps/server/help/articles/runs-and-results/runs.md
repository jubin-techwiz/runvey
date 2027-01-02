---
id: runs
title: Find a run
summary: Search and filter every run in the workspace by kind, status, environment and origin.
collection: runs-and-results
type: how-to
order: 1
keywords: [runs, history, results, filter runs, scheduled, ci, search runs, status]
related: [read-a-run, how-a-run-works]
---
**Runs** (`G` `R`) lists every run in this workspace, newest first.

## Filter the list

Type in **Search runs**, or filter by **Kind**, **Status**, **Environment** and **Origin**. **Clear filters** shows everything again. The arrow keys move through the rows and `Enter` opens one.

## Where a run came from

The origin says who or what started it:

- a person's name, for a run started by hand;
- **Scheduled · name**, for a run a [schedule](/help/schedules) started;
- **CI · token name**, for a run a [CI pipeline](/help/ci) started.

## Suites

A suite's row shows how many of its tests passed and failed. Expand it to see each test's run.

## How long runs are kept

By default the newest 1,000 finished runs are kept in each workspace; older ones are deleted with their steps and screenshots. A schedule can keep fewer of its own runs.
