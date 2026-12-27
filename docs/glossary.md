# Glossary

Runvey uses these words, and only these, in its interface and documentation.

| Term | Meaning |
|---|---|
| **Test** | Anything you can run to check behaviour: a single-request test case, a workflow or a suite. |
| **Test case** | A test of one request: what to send and the assertions its response must pass. |
| **Workflow** | An ordered set of steps (API calls, transforms, browser steps, nested workflows) that run as one test. |
| **Suite** | A named collection of test cases and workflows that run together, in order. Every member runs, even after one fails. |
| **Run** | One execution of a test, schedule, suite or CI request, with its result, timings and evidence. |
| **Step** | One action inside a workflow, such as an API call, a transform or a browser action. Steps run in order; the first that doesn't pass stops the workflow unless it is set to continue on failure, and the steps after it are skipped. |
| **Assertion** | A check on a response: its status, text the body contains, or a value at a JSONPath (`$.items[0].id`) that exists, equals, doesn't equal or matches a pattern. A step passes when all its assertions pass. |
| **Extract** | A value a workflow step takes from its response with a JSONPath and saves as a variable, such as `petId` from `$.id`. Later steps use it as `{{petId}}`. |
| **Poll until** | A step option that repeats a request every few seconds until its assertions pass (or a "fail when" check matches), up to a number of attempts. Use it to wait for work the API does in the background. |
| **Run status** | Where a run or step stands. **Queued**: waiting for a free slot. **Running**: in progress. **Passed**: every assertion passed. **Failed**: an assertion did not pass. **Error**: it could not finish, for example the request failed or a limit was reached. **Cancelled**: someone stopped it. **Skipped**: a step that did not run because an earlier one failed or it is turned off. |
| **Environment** | A named set of base URLs, headers, variables and secrets that a run uses. |
| **Workspace** | A private or shared space that holds tests, runs, APIs, environments and settings, with its own members and roles. |
| **API** | A description of a service you test, imported from an OpenAPI, Swagger or Postman definition. It lists the service's endpoints. |
| **Endpoint** | One operation of an API: a method and a path, such as `GET /pets/{petId}`, with its parameters, request body and responses. |
| **Production environment** | An environment marked as production. Runvey shows a Production badge while it is selected and asks before sending a request to it. |
| **Member** | A person with access to a workspace. Each member has one role: **owner** or **admin** (everything, including the workspace's name and members; only an owner can make someone an owner), **editor** (create, change and run tests, APIs and environments) or **viewer** (read only). |
| **Invitation** | A single-use link that lets a new person create an account and join a workspace with a chosen role. It expires after 7 days. |
| **Re-import** | Fetching an API's definition again and reviewing what changed (added, changed, removed and breaking endpoints) before applying it. |
