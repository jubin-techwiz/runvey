---
id: suites
title: Group tests into a suite
summary: Run several test cases and workflows together, in order, on one environment.
collection: apis-and-tests
type: how-to
order: 7
keywords: [suite, group, collection of tests, regression, smoke, members, order]
related: [tests, schedules, ci]
---
A suite runs a list of test cases and workflows in order. Every member runs, even after one fails, so one run shows everything that's broken.

## Build a suite

1. On **Tests**, open **New test** and choose **Suite**.
2. On **Members**, use **Find a test** and **Add a test** for each test case or workflow.
3. Use the arrows to change the order, and remove a member with its remove button.
4. Save.

## Environments in a suite

Every member runs on the suite's environment; a member's own environment doesn't apply.

## Run it

Choose **Run**. The run lists each member's result under **Tests in this suite**; open one to see its steps. Suites are what you usually [schedule](/help/schedules) or start from [CI](/help/ci).

## What isn't possible

- A suite can't contain another suite.
- Members run one after another, not in parallel.
