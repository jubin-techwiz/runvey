---
id: try-a-request
title: Try a request
summary: Send one real request to an endpoint and look at the response, without writing a test.
collection: apis-and-tests
type: how-to
order: 3
keywords: [try, send request, response, manual request, explore, call endpoint]
related: [apis, environments-and-secrets, code-snippet-generator]
---
Trying an endpoint sends one request and shows the response. Nothing is saved as a test.

## Send the request

1. Open an API, pick an endpoint, and choose **Try this endpoint**.
2. Fill in path parameters, query parameters, headers and the body. Values like `{{token}}` come from the environment.
3. Choose **Send**.

The request goes to the endpoint's address in the environment selected in the top bar. With no environment selected, type a full URL. The environment's default headers and secrets are added on the server, so they never reach your browser.

## Read the response

You see the status, time, headers and body. A very large body is cut and says so.

## Production environments

If the selected environment is marked production, Runvey asks before sending. Viewers can't send requests.

## Turn it into code or a test

**Copy as code** gives the same request as curl, JavaScript and other languages. On the endpoint, **Create test** makes it a test case.
