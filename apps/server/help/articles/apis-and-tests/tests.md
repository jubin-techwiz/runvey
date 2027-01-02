---
id: tests
title: Find and run tests
summary: Search, filter, run and delete test cases, workflows and suites.
collection: apis-and-tests
type: how-to
order: 5
keywords: [tests, list, search tests, run several, bulk run, delete test, new test, kinds]
related: [test-cases, workflows, suites]
---
**Tests** (`G` `T`) lists the test cases, workflows and suites in this workspace.

## Kinds of test

- A **test case** checks one request. See [Write a test case](/help/test-cases).
- A **workflow** runs steps in order and passes values between them. See [Build a workflow](/help/workflows).
- A **suite** runs a set of test cases and workflows together. See [Group tests into a suite](/help/suites).

## Make a new test

**New test** offers a blank **Test case**, **Workflow** or **Suite**, and also:

- **From an API**: one test case per endpoint you pick.
- **Record in browser**: click through your app while Runvey writes the steps. See [Record a browser test](/help/record-a-browser-test).
- **From a browser flow**: an API workflow from the calls a browser workflow makes.

## Search and filter

Type in **Search tests**, or filter by **Kind**. The arrow keys move through the rows and `Enter` opens one.

## Run or delete several

Tick tests (or **Select all**), then run or delete them. Runs use each test's own environment, or the one in the top bar. If that is a production environment, Runvey asks first. Deleting can't be undone; if a workflow or suite still uses a deleted test, those steps fail when they run.
