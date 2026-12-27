# Glossary

Runvey uses these words, and only these, in its interface and documentation.

| Term | Meaning |
|---|---|
| **Test** | Anything you can run to check behaviour: a single-request test case, a workflow or a suite. |
| **Workflow** | An ordered set of steps (API calls, transforms, browser steps, nested workflows) that run as one test. |
| **Suite** | A named collection of tests that run together as a batch. |
| **Run** | One execution of a test, schedule, suite or CI request, with its result, timings and evidence. |
| **Step** | One action inside a workflow, such as an API call, a transform or a browser action. |
| **Environment** | A named set of base URLs, headers, variables and secrets that a run uses. |
| **Workspace** | A private or shared space that holds tests, runs, APIs, environments and settings, with its own members and roles. |
| **API** | A description of a service you test, imported from an OpenAPI, Swagger or Postman definition. It lists the service's endpoints. |
| **Endpoint** | One operation of an API: a method and a path, such as `GET /pets/{petId}`, with its parameters, request body and responses. |
| **Production environment** | An environment marked as production. Runvey shows a Production badge while it is selected and asks before sending a request to it. |
| **Member** | A person with access to a workspace. Each member has one role: **owner** or **admin** (everything, including the workspace's name and members; only an owner can make someone an owner), **editor** (create, change and run tests, APIs and environments) or **viewer** (read only). |
| **Invitation** | A single-use link that lets a new person create an account and join a workspace with a chosen role. It expires after 7 days. |
| **Re-import** | Fetching an API's definition again and reviewing what changed (added, changed, removed and breaking endpoints) before applying it. |
