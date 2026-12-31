# ADR-0015: Re-run from the failed step: an encrypted snapshot, matched by step id, refused when it can't be trusted

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-31 |

## Context
A long workflow that fails at step 7 forces a person to run steps 1 to 6 again after fixing step 7: signing in, creating test data, waiting for jobs. The values those steps extracted (a token, an order id) are what step 7 needs. Four forces shape how a run can be continued:

- **The values can be secrets.** A token extracted at step 1 is as sensitive as a password, and run records are kept for weeks.
- **The workflow changes between the failure and the re-run.** That's the point: the person fixed something. Steps can be added, removed, reordered or turned off.
- **Some state can't be captured.** A browser step leaves a page, cookies and a sign-in in a browser that is gone when the run ends.
- **A wrong resume is worse than none.** Continuing with values from steps that no longer match would pass or fail for reasons nobody can see.

## Decision
- **The snapshot.** When a workflow run fails, the executor keeps the run-time variables the run started with and the values steps had extracted **just before the first failed top-level step**, with the names of the secret ones.
  - Environment and workflow variables aren't in it: a resume reads them fresh.
  - It's stored **encrypted** with the instance keyring (AES-GCM, bound to `run:<id>:resume`), never in plaintext, and never returned by the API.
  - A snapshot over 1 MB isn't kept, and the run says so.
- **A resume is a new run** of the workflow's **current** definition, on the environment the failed run used. It starts at the failed step, **matched by its step id, not its position**, with the snapshot's values; secret ones stay masked and host-bound as before.
  - The steps before it are shown as **reused**: not sent again, linking to the run they came from. The new run records `resumedFrom` (run and step), and the run detail says "Continued from run #N at step M".
  - Production confirmation applies as for any run.
- **The six refusal rules,** checked in this order, each with its reason shown on the disabled "Re-run from step N" button:
  1. The run isn't a failed workflow run.
  2. The run kept nothing to resume from (no snapshot, or it was over 1 MB).
  3. The failed step was removed from the workflow.
  4. A step now before it, and turned on, didn't pass (or wasn't reused) in that run: the steps before it changed.
  5. A step before it is a browser step, whose page and sign-in can't be restored.
  6. The environment the run used was deleted.

## Alternatives considered
- **Match by position.** Simpler, but after a reorder "step 3" is a different step, and the values it gets were made for another.
- **Resume the old definition, as it was when the run failed.** That would re-run the bug the person just fixed.
- **Keep the snapshot in plaintext, masked only in the API.** One database leak or backup would expose every recent token. Encryption costs a few microseconds per run.
- **Capture browser state (cookies and local storage) to resume after a browser step.** Pages hold state outside cookies (in memory, in service workers, on the server against the session), so a "restored" page would often look right and act wrong. Refusing is honest; re-running the whole workflow is always offered.

## Consequences
- A resume is only as good as the extracted values. A step that changed something outside the run (created an order) isn't undone, and the resumed run builds on it.
- Rotating the instance keyring makes older snapshots unreadable. Their runs then refuse to resume, rather than resume wrongly.
- Refusal rule 4 refuses some resumes a person might expect to work, such as after inserting a new step before the failed one. The reason tells them to re-run the whole workflow.
- Every new step type must say whether its state survives a run. Rule 5 covers browser steps; one that can't be restored needs its own rule.
