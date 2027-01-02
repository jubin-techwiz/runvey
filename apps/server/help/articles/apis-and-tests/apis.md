---
id: apis
title: Browse an API's endpoints
summary: Find endpoints by tag, method or path, read their definitions and see which tests use them.
collection: apis-and-tests
type: how-to
order: 2
keywords: [api, endpoints, browse, tags, methods, endpoint inspector, tests using, delete api]
related: [try-a-request, import-an-api, test-cases]
---
**APIs** (`G` `A`) lists the APIs imported into this workspace. Open one to see its endpoints.

## Find an endpoint

On the **Endpoints** tab, filter by **Tag** and **Method**, or type part of a path in **Filter endpoints**. The arrow keys move through the list and `Enter` opens an endpoint.

## Read an endpoint

An open endpoint shows its parameters, **Request body** and responses, from the definition. From there you can:

- **Try this endpoint**: send a real request. See [Try a request](/help/try-a-request).
- **Create test**: make a test case from it.
- **Generate tests**: ask AI for draft test cases to pick from (when AI is set up).
- **Copy as code**: the request as curl, JavaScript, Python and more.

## See which tests use an endpoint

The **Tests** tab lists the tests that call the selected endpoint, with their last run. Run one from there.

## Delete an API

Open the row's actions menu on **APIs** and choose **Delete API**.
