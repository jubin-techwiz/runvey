# ADR-0012: API workflow from a browser flow: a draft built by rules, never holding a secret

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-30 |

## Context
A browser flow is slow and brittle compared with the API calls behind it. People who record a flow, or who already have a browser workflow, often want those calls as an ordinary API workflow they can run fast in CI. Runvey has what it needs: every browser context keeps a network log (ADR-0011). Four forces shape the feature:

- **A network log is full of secrets.** It holds sign-in passwords, bearer tokens, session cookies, CSRF tokens, one-time codes, and values the person typed, some of them inside longer text (a GraphQL query, a JSON-RPC parameter, a URL path).
- **A log is mostly noise.** It has page assets, analytics, CORS preflights, polling, and the page host's own config files next to the real API.
- **Replaying calls changes data.** A draft's "Create invoice" really creates an invoice when it runs.
- **Rules, not AI, in M3a.** The spec keeps AI help for M4, so the draft must be good from rules alone.

## Decision
- **A draft to review, not a workflow.** The server builds an `ApiDraft` and stores nothing. The web app holds it while the person reviews it and sends it back with each request. Only "Create" makes something: an ordinary workflow through the same `createWorkflow` as the editor.
- **Three sources:**
  - a stopped recording (`POST /recordings/:id/api-draft`);
  - a capture run (`POST /api-drafts/capture-run`), which runs the workflow once as a normal run in History, with its browser keeping up to 2000 calls. It needs `confirmedRun: true` because it really runs, and a protected environment needs the production confirmation as any run does;
  - a browser step of a stored run (`POST /api-drafts/from-run`). Stored logs are masked and cut, so this draft is **reduced quality**: no values passed from call to call, status checks only, and a `reduced-quality` warning.
- **Filtering by rules.** Analytics hosts and paths, assets (by the browser's resource type, or by content type for entries without one), preflights, and repeated GETs are hidden with a reason the person can see and undo. Two POSTs to one URL are two calls. A draft holds at most 200 calls and says so when it left some out.
- **The API host comes from the traffic.** The host with the most API-like calls (weighted up for writes, credentials and `/api`, `/rest`, `/graphql`, `/v1` paths) is primary, and the environment's base URL applies to it. Every other host gets a `{{baseUrlN}}` variable and starts unselected.
- **Names and groups.** Calls are named `<Verb> <resource>` ("List customers", "Send invoice", "Log in") and grouped under the recorded action or browser step that caused them. Labels never carry a typed value or a query string.
- **Values chain.** A token or id a response gives, which a later request uses, becomes an extract on the earlier call and a `{{variable}}` in the later one. A token found this way is not a secret to type.
- **Checks from what was recorded.** Each call checks its recorded status, and that each stable top-level field of a JSON answer still exists. A value is never asserted.
- **A draft never holds a secret.** Every credential becomes an empty secret variable:
  - by name: authorization (with its scheme kept), CSRF and API-key headers, sensitive body and query fields, card data and one-time codes;
  - by value: every value the person typed and every secret the capture run used, wherever it appears, even inside longer text; any JWT; and the opaque value after a path word like `password-reset`;
  - by shape: a body whose text reads like a credential (a password inside a GraphQL query) is left out, with a note;
  - cookies: only their names are ever captured. A call that sends a session cookie set earlier in the flow gets a `{{sessionCookie}}` placeholder and a `cookie-session` warning. Runvey does not reproduce browser cookies: the person keeps the sign-in call first or supplies the session.
- **Preview without side effects.** `POST /api-drafts/preview-run` sends the selected calls through the API step runner (variables, the secrets policy, checks, extracts) and stores nothing. It sends only GET calls unless `confirmedMutating` is true, decided before the first request. A secret with no value stops it before anything is sent. A call whose provider did not pass waits instead of being sent with a missing token. The result is masked of every secret the preview used.
- **Secrets are not saved.** The created workflow keeps the draft's plain variables only; its description names each secret to set in an environment, where secrets are encrypted and go only to that environment's hosts. Not even an empty secret is saved: workflow variables apply over the environment's, so an empty one would hide the real value.
- **Limits.** Every route needs `write`, and the five share a limit of 30 requests a minute per person.

## Alternatives considered
- **AI to pick and name the calls.** Better on unusual APIs, but the spec puts AI help in M4 and a draft must work without a provider. Rules first; AI can improve a draft later.
- **Storing drafts on the server.** It would let a draft survive a reload, but a stored draft is one more place secrets could end up. Holding it in the browser keeps the server's only copy of the captured calls in memory, briefly.
- **Copying cookies into the workflow.** It would make some cookie-session flows replay at once, but a copied session cookie is a long-lived credential in a workflow anyone in the workspace can read. A placeholder and a warning keep that choice with the person.
- **A preview that runs everything by default.** Faster to try, but a preview should never change data by surprise.

## Consequences
- An API workflow from a browser flow takes a review, not a rewrite, and holds no secret: the person sets each one in an environment.
- Rules miss some APIs: an unusual auth scheme, a token in a custom header with an innocent name. The review shows every call and header, and hidden calls can be restored.
- A cookie-only sign-in can't be replayed as recorded; the person keeps the sign-in call first or supplies the session.
- A capture run is a real run: it can change data, and it appears in History.
- Reference: Stitch ADR 0006, ported for Runvey.
