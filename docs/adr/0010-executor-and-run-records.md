# ADR-0010: Executor, step registry and run records

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
M2 runs test cases, workflows and suites against an environment, and people open a run afterwards to see why it failed. Three forces shape how:

- **Runs hold secrets in flight.** A request carries the environment's token, an API can echo it in a response, and a transform can derive a value from it. Anyone in the workspace can open a run, so whatever a run stores or streams has to be safe to show.
- **Runs are long and unbounded.** A workflow can poll for 30 minutes or nest other workflows. The request that starts a run can't wait for it, and one workspace's runs must not starve the server.
- **More step types are coming.** M3 adds browser steps and M5 adds load and MCP steps. Each new type should be one handler, not another branch through the executor.

## Decision
- **One executor, one registry.** `runSequence` runs every kind of test. A test case is one `request` step, a workflow is its steps, and a nested workflow is a `workflow` step that runs `runSequence` on a copy of the caller's variables. Each step type is a handler in `stepRegistry`. A type with no handler (browser, until M3) runs as an error step, "This step type isn't available yet."
- **Stitch's sequence rules, ported exactly:**
  - steps run in order;
  - the first step that doesn't pass stops the run unless it continues on failure;
  - steps that are off are skipped and not counted;
  - suite members always all run.
- **One request pipeline.** API steps and Try send through `RequestRunner`. It handles the network guard, per-record credential hosts and secret markers (ADR-0007).
- **Masked at rest.** Every step goes through `maskStep` before it is written to `run_steps` or sent as a live event:
  - every secret value the run used (`KnownSecrets`), and any value derived from one, is scrubbed;
  - credential headers read `[REDACTED]`;
  - the cURL line is rebuilt from the masked request.

  If masking throws, only the step's name, status and timing are kept. Nothing in `runs` or `run_steps` holds a secret.
- **Runs are rows first.** `POST /runs` checks the environment (404, 409, and the production confirmation). It then writes a `queued` row and answers 202 before anything executes. The row moves `queued → running → passed | failed | error | cancelled`, and each step is stored as it completes.
- **One in-process queue.** It runs jobs first in, first out, with at most `RUNVEY_MAX_CONCURRENT_RUNS` at once. Each job runs in the workspace context of the request that started it. Cancelling a queued run removes it from the queue. Cancelling a running run aborts its signal, which reaches the in-flight HTTP request and the poll wait.
- **Budgets:**
  - **Per run:** `RUNVEY_RUN_MAX_STEPS`, `RUNVEY_RUN_MAX_DEPTH` and `RUNVEY_RUN_MAX_SECONDS` are shared by everything nested in one run. The executor also yields to the event loop between steps.
  - **Per workspace:** `RUNVEY_RUN_HISTORY_LIMIT` keeps the newest finished top-level runs and prunes older ones after each run.
- **Stored bodies are capped at 1 MiB** (`truncated: true`, and `sizeBytes` keeps the real size). Assertions and extracts still see the whole body, up to `RUNVEY_MAX_RESPONSE_MB`.
- **Restarts:** before listening, the server marks runs left `queued` or `running` as `error`, "Runvey restarted during this run."

## Alternatives considered
- **A job queue in the database (pg-boss, or a `runs` poller)** would survive restarts and spread runs across servers. It also adds a dependency and a second moving part for a single-container product. The run row is already the durable record, so moving the queue into it later is a change to `RunQueue` only.
- **Storing runs unmasked and masking on read** keeps more for debugging. It also puts secrets in backups, exports and every future reader of the table. Masked at rest is the only version that can't leak through a forgotten code path.
- **One executor per kind** (as early Stitch had) duplicated the sequence rules three times. A registry keeps the rules in one place, and new step types stay additive.

## Consequences
- **Re-running from a failed step (M3) needs more.** Stored variables are masked, so re-running from the failed step needs an encrypted context snapshot per run. That is planned with the canvas run bar.
- **Restarts and scale-out:** runs don't survive a restart, they are marked as interrupted. With more than one server, each one runs only the runs it started, so cancel has to reach the server that runs it. Until the queue moves into the database, Runvey runs as one server.
- **Masking costs readability.** A value derived from a secret (a decoded token's claims) reads `[REDACTED]` in the run detail, though the run itself used the real value.
