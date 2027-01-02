---
id: workflows
title: Build a workflow
summary: Add API requests, transforms, browser steps and other workflows as steps, and set their order.
collection: workflows
type: how-to
order: 1
keywords: [workflow, steps, canvas, list, add step, transform, nested workflow, continue on failure, poll until, retry]
related: [first-workflow, variables-and-extracts, workflow-history, browser-steps]
---
A workflow is an ordered set of steps that run as one test. Each step can pass values to the steps after it.

## Add steps

On **Steps**, open **Add step** and choose:

- **API request**: one request with its own assertions. Pick an **Endpoint** to fill it in, then change anything.
- **Transform**: work on values without a request: **Decode a JWT**, **Parse JSON**, **Set variables** or a **JavaScript expression**. Expressions run in a sandbox and see the variables so far by name.
- **Run a workflow**: runs another workflow inside this one, with a copy of this workflow's variables.
- **Browser**: drives a real browser. See [Browser step actions and settings](/help/browser-steps).

Select a step to edit it in the **Step inspector**.

## Set the order

The **Canvas** shows steps as boxes: draw a line from one box to another to set the order, or use a box's menu to move it up or down. **List** shows the same steps as a list with arrows.

## When a step fails

The first step that doesn't pass stops the workflow, and the steps after it are skipped. Tick **Continue if this step fails** on a step to carry on anyway; the run still fails.

## Wait for background work

On a request step's **Poll** tab, **Poll until it passes** repeats the request until its assertions pass. Set **Every (seconds)** (0.5 to 60), **Give up after (seconds)** (up to 1800), a **Backoff** (same wait, longer each time, or the API's `Retry-After`) and an optional **Stop early when** check.

## Workflow variables

On **Settings**, workflow variables are defaults for this workflow. They win over the environment's; values set at run time and extracts win over them. **Environment** makes every run use one environment.

## Saving when someone else edited it

If someone saved the workflow while you were editing, **Changed elsewhere** offers their version. Every save is kept as a version: see [Workflow history](/help/workflow-history).
