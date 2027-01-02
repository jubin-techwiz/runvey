---
id: ci
title: Run tests from CI
summary: Start a run from a CI pipeline with an API token, wait for it and fail the build when a test fails.
collection: automation
type: how-to
order: 3
keywords: [ci, pipeline, github actions, gitlab, jenkins, api token, token, junit, continuous integration, build]
related: [suites, runs]
---
A pipeline can run a suite, workflow or test case, wait for it, keep a JUnit report and fail the build when a test fails.

## Create a token

Go to **Automation → CI** and choose **Create token** (owners and admins only).

- **Name** it after where it's used, such as `GitHub Actions · web app`.
- Pick what it may do: start runs and read their results, or read only.
- Tick **Allow runs on protected environments** only if the pipeline must run on production.
- Choose when it **Expires**: in 30, 90 or 365 days, or never.

The token is shown once. **Copy token** and keep it in your CI system's secret store as `RUNVEY_TOKEN`. Never paste it into a pipeline file.

## Add it to your pipeline

**Run from your pipeline** builds a snippet for the test and environment you pick. **Copy snippet** and add it to your pipeline. The script waits for the run, writes JUnit XML that most CI tools show as test results, and exits 0 only if every test passed.

## Find CI runs

Runs from a pipeline appear in **Runs** as **CI · token name**.

## Revoke a token

**Revoke token** stops every pipeline that uses it at once. Runvey keeps only a fingerprint of each token, so a lost token can't be shown again: revoke it and create another.

## What isn't possible

- A token works only for starting runs and reading results. It can't read environments or secrets, change settings, or use AI.
