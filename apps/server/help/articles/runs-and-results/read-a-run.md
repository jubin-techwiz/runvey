---
id: read-a-run
title: Read a run and see why it failed
summary: Follow a run step by step, read each request and response, and re-run it.
collection: runs-and-results
type: how-to
order: 2
keywords: [run detail, failed, why did it fail, request, response, assertions, re-run, cancel, curl, explain failure, compare response]
related: [runs, browser-step-failed, how-a-run-works, diff-studio]
---
A run opens at its first failing step, so the reason is the first thing you see.

## Follow the steps

The timeline lists each step with its status and time; a nested workflow's steps are listed under it. A run still going updates live; **Show live view** shows a browser step's page while it works, and **Cancel run** stops it.

## Read a step

Select a step to see:

- the request it sent, with secrets masked, and the response it got (status, headers and body);
- **Assertions**: each check, what was expected and what came back;
- the variables it saved, and its log.

A stored body is cut at 1 MB. **Compare…** opens the response in [Diff Studio](/help/diff-studio) to compare it with another.

## Re-run

- **Re-run on** the same environment, or **Re-run on another environment…**.
- **Re-run from step N** re-runs a failed workflow from the step that failed, with the values earlier steps extracted in this run. Earlier steps aren't sent again.
- **Copy as cURL** copies a request step to run it yourself.

## Ask AI why

**Explain this failure** sends the failing step to AI, with secrets removed, and answers with why it failed and fixes you can apply (when AI is set up). Editors can apply a fix; it saves the test.

## Delete a run

Deleting removes its steps, requests and responses. This can't be undone.
