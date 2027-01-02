# ADR-0018: Service environments: each environment gives every API its own URL and names its web apps

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2027-01-02 |

## Context
An environment is a deployment tier: Local, Dev, QA, Staging, Production. Until now it held one base URL, and that URL took the place of every imported API's own. A suite runs every member on one environment, so a suite that calls two services, or an API and a web app, sent some requests to the wrong host. A browser recording saved full addresses, so it ran on one tier only.

The industry model is one address per service inside each tier (a service map, as in ReadyAPI environments), the same test promoted from tier to tier with only the environment changing, and each service's credentials going only to that service. Four forces shape how Runvey follows it:

- **Existing runs must not change.** Workspaces with one service rely on the environment's URL overriding the API's own (Local overriding an imported `https://api.prod…`).
- **A service's token must never reach another service**, even when both belong to the same environment.
- **People find out at run time.** A suite that reaches the wrong host fails late and far from the cause.
- **Recordings should run on every tier**, not only the one they were recorded on.

## Decision
- **What an environment holds.** Its fallback base URL (the old base URL, renamed in the interface only), its headers, variables and trusted hosts as before, plus **API settings** (per imported API: a base URL, default headers and variables, each optional; a row exists only when something is set) and **web apps** (a name and an http(s) address, maybe with a path). A web app's name can't also be a variable's in the same environment.
- **Which base URL a request uses.** For a request whose URL is a path, from API *S* on environment *E*, the first that is set wins:
  1. *E*'s base URL for *S*;
  2. *E*'s fallback base URL;
  3. *S*'s own base URL (the confirmed service URL, then the detected one);
  4. nothing: the step fails with "*E* has no URL for *S*. Add one in Settings → Environments → *E*." (with no environment: "Pick an environment, or give *S* a base URL.").

  A full URL written on a request is used as written and never makes its host trusted.
- **The fallback stays ahead of the API's own URL on purpose.** Putting it behind would change existing runs that rely on the environment overriding an imported URL. The case that motivated this work, two services behind one fallback, is caught by the environment check instead (a *shared fallback* gap).
- **Values and headers.** One new layer: the API's own, then the environment's, then **the environment's values for this API**, then run values. Headers merge in the same order, with the request's own last. Web apps are variables at the environment layer (`{{shop}}`), in API and browser steps alike.
- **Three credential records**, each sent only to its own hosts:

  | Record | Its credentials | Go only to |
  |---|---|---|
  | The imported API | its default headers and secret variables | its confirmed and detected URLs |
  | The environment | its default headers and secret variables | its fallback URL, every per-API URL, every web app URL and its trusted hosts |
  | The environment's settings for API *S* | that row's headers and secret variables | the row's URL, or, if it has none, the host *S* resolves to in *E* |

  So QA's token for the Pets API never reaches QA's Orders host. Changing any of those addresses in an environment that holds secrets needs an owner or admin, as the base URL did. A browser step types an environment secret only on the environment's hosts, which now include its web app addresses.
- **The environment check warns and never blocks.** `GET /api/environments/{id}/check?kind=&id=` walks a test, a workflow (nested ones once each, disabled steps skipped) or a suite's members. It lists:
  - APIs with no URL;
  - two or more APIs sharing the fallback URL;
  - `{{names}}` in request and browser URLs that nothing defines;
  - workflow variables that hide a web app.

  The run line, the suite page, the schedule form and the CI snippet each check the environment they will actually run on. Run and Save stay enabled: a partly covered suite still gives useful results, and the check errs towards silence rather than repeating the executor's scoping.
- **Recordings use web app names.** When a recording's start URL is on a web app of the chosen environment, every address under it is saved as `{{name}}/…`. With none, the save stage offers to add the start address as a web app, which replaces the trusted-host offer. The step editor offers the same for a Go to URL.

## Alternatives considered
- **Variables only (the Postman way).** Document a `{{petsUrl}}` convention and change nothing. There is no per-service credential scoping and no check, every test needs editing, and recordings stay tied to one tier.
- **A workspace service catalogue.** Services as their own objects, with environments mapping service to URL. It's the cleanest model, but it's a new object to navigate and migrate to, for little gain: APIs are already workspace objects, and a web app is a name and an address.
- **The API's own URL ahead of the fallback.** It's more intuitive for several services, but it silently changes every existing single-service run.
- **Blocking a run when something is missing.** It's safer on paper, but it stops a suite whose other members would have passed, and the check can't see everything the executor resolves.

## Consequences
- One suite reaches every service on one environment, and Duplicate makes the next tier from the last one (with secrets emptied and production off).
- A new API in a workspace whose environments have a fallback URL uses that fallback until someone gives it its own URL; the overview grid on Settings → Environments shows "Uses fallback" so this is visible.
- Environment-wide headers and secrets still go to all of the environment's hosts. A token for one service belongs on that API's row, and the form's hint says so.
- Single-service workspaces see no change: with no API rows, URLs, headers and credentials resolve exactly as before.
- Importing from the earlier tool (M5) maps onto this without new design. Each per-source configuration becomes an API row: its base URL, its default headers (a Bearer or Basic shortcut becomes an `Authorization` header) and its variables. Its global fallback URL becomes the fallback base URL.
