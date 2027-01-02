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
| **Browser step** | A workflow step that drives a real browser through a list of actions, then can extract values from the page or its network calls. |
| **Action** | One thing a browser step does: go to an address, click, fill, type, choose in a list, tick, wait, take a screenshot or run JavaScript. |
| **Selector** | How an action finds its element on the page, such as `role=button[name="Sign in"]` or `#email`. |
| **Fallback selector** | Up to five more selectors an action tries, in order, when its selector finds nothing. A run that used one says **Fallback used**, and **Use this selector** makes it the action's selector. |
| **Recording** | A browser session in which Runvey captures what you click and type in a live view, then turns it into a browser step for you to review and save. |
| **Live view** | The picture of a remote browser, streamed while it works: read-only for a run, and driven with your mouse and keyboard while recording. |
| **Screenshot** | A picture of the page a browser step took: when an action fails, when the step passes, or after every action, as its settings say. |
| **API workflow** | A workflow of API calls made from the calls a browser flow's pages sent, reviewed in a draft before it is created. |
| **Canvas** | A workflow's steps drawn as boxes joined by lines, beside the List view of the same steps. Drawing a line from one box to another sets the order; each box's menu can also move it up or down. |
| **Version** | A numbered copy of a workflow, kept each time a save changes it, with who saved it, when, and what changed. The workflow's History tab lists them and compares any one with the current version. |
| **Restore** | Making an earlier version of a workflow current again. It is saved as a new version, so history only grows. |
| **Re-run from the failed step** | Running a failed workflow again from the step that failed, with the values the earlier steps extracted in that run, instead of from the start. |
| **Reused step** | A step a run didn't send again because it was re-run from a later step. It shows the run its values came from. |
| **Form fields** | A request body sent as `multipart/form-data`: named text fields and uploaded files. |
| **Schedule** | A test, workflow or suite that runs on a timetable (a cron expression in a time zone), on an environment you choose, and tells your team when it starts failing. |
| **Overlap policy** | What a schedule does when a run is due while its previous run is still going: skip it (noted in the history) or run it after, with at most one waiting. |
| **Catch-up** | What a schedule does about runs that were due while Runvey wasn't running: skip them (each noted as missed) or run once when Runvey is back. |
| **Alert channel** | Where a schedule sends alerts: a Slack or Microsoft Teams channel, a webhook, or email to a list of people. A webhook's address is stored encrypted and shown by its host only. |
| **API token** | A secret that lets a CI pipeline start runs in a workspace and read their results, and nothing else. It is shown once; Runvey keeps only a fingerprint. |
| **CI run** | A run started by a CI pipeline with an API token. It appears in Runs as `CI · <token name>`. |
| **Environment** | A deployment tier, such as Local, QA, Staging or Production: where each API and web app is in that tier, with the headers, variables and secrets a run uses there. |
| **Fallback base URL** | An environment's address for every API that has no URL of its own in that environment. An API's URL in the environment comes first, then the fallback, then the API's own URL. |
| **Web app** | A site a browser step opens, named in an environment (`shop` at `https://qa.shop.example`). Steps write `{{shop}}/cart`, so the same workflow runs on every environment that names the web app. Its address is one of the environment's hosts, so the environment's passwords can be typed there. |
| **Environment check** | What an environment lacks for a test, workflow or suite, shown before it runs: an API with no URL, APIs sharing the fallback URL, `{{names}}` nothing defines, and variables that hide a web app. It warns and never stops a run. |
| **AI provider** | A service that runs the AI model Runvey uses, such as Anthropic, OpenRouter or a local Ollama, set up by an instance admin in Settings → AI with a base URL, a key if needed and a model. The default provider serves every workspace. |
| **Proposal** | What an AI feature answers with: an explanation, a selector, edits, assertions, findings or draft tests. A proposal never changes a test by itself; it applies only when you click Apply, Accept, Add or Create. |
| **AI usage** | The record of each AI call: the workspace, feature, model and tokens in and out. Settings → AI shows this month's usage, and an instance admin can cap a workspace's monthly tokens. |
| **Help article** | A page of Runvey's help, shipped with the product so it matches the running version. The Help sheet (`?`) shows the articles for the page you're on; the Help Center lists them all. |
| **Help mode** | The ✦ panel's second mode, beside the assistant: **Ask AI** answers how-to questions only from the help articles, cites them, and says so when they don't cover a question. It sees nothing from the workspace and saves nothing. |
| **Tool** | A utility opened from ⌘K, such as Diff Studio or Cron Studio. It opens as a dialog over the page, and has its own address (`/tools/<id>`) for links. Nothing typed into a tool is stored. |
| **Workspace** | A private or shared space that holds tests, runs, APIs, environments and settings, with its own members and roles. |
| **API** | A description of a service you test, imported from an OpenAPI, Swagger or Postman definition. It lists the service's endpoints. |
| **Endpoint** | One operation of an API: a method and a path, such as `GET /pets/{petId}`, with its parameters, request body and responses. |
| **Production environment** | An environment marked as production. Runvey shows a Production badge while it is selected and asks before sending a request to it. |
| **Member** | A person with access to a workspace. Each member has one role: **owner** or **admin** (everything, including the workspace's name and members; only an owner can make someone an owner), **editor** (create, change and run tests, APIs and environments) or **viewer** (read only). |
| **Invitation** | A single-use link that lets a new person create an account and join a workspace with a chosen role. It expires after 7 days. |
| **Re-import** | Fetching an API's definition again and reviewing what changed (added, changed, removed and breaking endpoints) before applying it. |
