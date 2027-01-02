---
id: how-a-run-works
title: How a run works
summary: What happens when you run a test, from the queue to the result, and what each status means.
collection: getting-started
type: concept
order: 6
keywords: [run, status, queued, running, passed, failed, error, cancelled, skipped, limits]
related: [read-a-run, runs, environments-and-secrets]
---
A run is one execution of a test case, workflow or suite, with its result, timings and evidence.

## From start to finish

1. You choose **Run**, a [schedule](/help/schedules) starts it, or a [CI pipeline](/help/ci) does.
2. Runvey picks the environment: the test's own, or the one selected in the top bar. If the environment is marked production, Runvey asks first.
3. The run waits as **Queued** when others are running. By default four run at once.
4. Steps run in order on the server. Variables are filled in, secrets are added, and each response is checked against the step's assertions.
5. The first step that doesn't pass stops a workflow, unless it is set to continue. A suite runs every member, even after one fails.

Runs happen on the Runvey server, not in your browser, so closing the page doesn't stop them.

## Statuses

| Status | Meaning |
|---|---|
| **Queued** | Waiting for a free slot. |
| **Running** | In progress. |
| **Passed** | Every assertion passed. |
| **Failed** | An assertion didn't pass. |
| **Error** | It couldn't finish, for example the request failed or a limit was reached. |
| **Cancelled** | Someone stopped it. |
| **Skipped** | A step that didn't run, because an earlier one failed or it is turned off. |

## Limits

An instance admin sets these in Runvey's settings. By default a run may take 30 minutes and 2,000 steps, a run stores at most 1 MB of each response body, and the newest 1,000 finished runs are kept in each workspace.
