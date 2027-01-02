---
id: test-cases
title: Write a test case
summary: Set the request a test case sends and the assertions its response must pass.
collection: apis-and-tests
type: how-to
order: 6
keywords: [test case, assertion, status code, jsonpath, body contains, request, headers, body, form data, file upload]
related: [tests, how-a-run-works, variables-and-extracts]
---
A test case sends one request and checks the response with assertions.

## Set the request

On **Steps**, set the **Method** and **URL**, then the query parameters, headers and body. Write a path parameter as `{petId}` in the URL; its row then appears below. `{{name}}` takes a value from the environment.

The body is either:

- **Text body**: sent as written. Add a `Content-Type` header if the API needs one.
- **Form**: fields and files, sent as `multipart/form-data`.

The environment's default headers are added on the server; a header you set here wins.

## Add assertions

Choose **Add assertion** and pick what to check:

- the status, such as `200`;
- text the response body contains;
- a value at a JSONPath such as `$.items[0].id`: it exists, equals, doesn't equal, or matches a pattern.

With no assertions, the test passes whenever the request gets an answer. **Suggest assertions** asks AI for assertions based on the last response (when AI is set up).

## Pick the environment

On **Settings**, **Environment** makes every run of this test use one environment instead of the one in the top bar. **Tags** help you find it later.

## Run it

Choose **Run**. **Last run** shows the response and each assertion. The **Runs** tab lists earlier runs.
