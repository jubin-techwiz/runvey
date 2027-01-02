---
id: first-test
title: Create your first test
summary: Import an API, turn an endpoint into a test case and run it.
collection: getting-started
type: tutorial
order: 2
keywords: [start, first, quick start, tutorial, test case, begin]
related: [import-an-api, test-cases, how-a-run-works]
---
This takes about five minutes. You need the address of an API definition (OpenAPI, Swagger or a Postman collection), or the file itself.

## Import the API

1. Go to **APIs** (`G` `A`) and choose **Import API**.
2. Paste the definition's URL, upload the file, or paste its text.
3. Choose **Import API**. Its endpoints are listed.

More in [Import an API](/help/import-an-api).

## Add an environment

An environment says where the API runs, such as a staging server. Open **Settings → Environments**, choose **Add environment**, give it a name and a **Fallback base URL** such as `https://staging.example.com`, and save. Pick it in the top bar. See [Environments and secrets](/help/environments-and-secrets).

## Make a test case

1. Go to **Tests** (`G` `T`), open **New test** and choose **From an API**.
2. Tick one or more endpoints and choose the **Create** button, which says how many tests it makes.

Each endpoint becomes a test case that checks for status 200, with example values in its path and query.

## Run it

Open the test case and choose **Run**. The result appears beside the request: the status, the response and each assertion. Every run is also kept in **Runs**. If it fails, [Read a run](/help/read-a-run) shows why.

## Next steps

- Add checks in [Write a test case](/help/test-cases).
- Chain requests in [Create your first workflow](/help/first-workflow).
- Run it every morning with a [schedule](/help/schedules).
