# ADR-0016: The scheduler: polling ticks, compare-and-set claims, next run planned from now

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-31 |

## Context
A schedule runs a test, workflow or suite on a cron expression in a named time zone, with nobody watching. Five forces shape how it fires:

- **Edits happen at any time.** A schedule can be paused, retimed or deleted while it is due, or while a tick is reading it.
- **Runvey runs as one process per database.** During a deploy the old and the new process can overlap for a moment, and even then a run must not start twice.
- **Runvey is sometimes down.** A restart, a deploy or a sleeping laptop leaves runs that were due while nothing was running.
- **Runs are slow and limited.** A suite can take longer than its interval, and every run shares `RUNVEY_MAX_CONCURRENT_RUNS` with people's own runs.
- **Nobody picked an environment.** The environment selected in the header belongs to a person's browser; a 02:00 run has no browser.

## Decision
- **Polling ticks.** Every `RUNVEY_SCHEDULER_TICK_SECONDS` (default 5) the scheduler reads the enabled schedules of active workspaces whose `next_run_at` has passed. There is no timer per schedule (the design Quartz's JDBC store uses): an edit only rewrites a row, and a clock jump or a long pause is handled by the same code as a normal tick. `RUNVEY_SCHEDULER=off` stops the ticks; Run now still works.
- **Claims by compare-and-set.** A tick claims a due schedule with one conditional update: `SET next_run_at = <next> WHERE id = $1 AND next_run_at = <the value it read>`. Only one process can move the value it read, so a run fires once however many processes tick, and an edit that lands mid-tick wins (the claim then matches nothing).
- **The next run is planned from now, before the run starts.** A crash between the claim and the run loses that run without a note (the claim has already moved past it) but never starts it twice, and downtime never causes a burst of catch-up runs.
- **Overlap.** When a run is due while the previous one is still going, the schedule either skips it, noted as `Skipped: the previous run was still going.`, or queues it to start when the previous one ends, with at most one waiting.
- **Catch-up.** A due time older than `RUNVEY_SCHEDULE_MISSED_AFTER_SECONDS` (default 60) is missed. Missed runs are either skipped, with one note at the first time missed (`Missed: Runvey wasn't running at <time>.`), or run once when Runvey is back, however many were missed. Skipped and missed entries keep the newest 20 per schedule and never push real runs out.
- **Unattended environment rules.** A scheduled run uses the schedule's environment, else the target's own, else none, never the one selected in the header. If that environment was deleted, or the target was, the run is an error run with the reason rather than a run without it. A protected environment needs `confirmProduction` when the schedule is saved or turned back on.
- **Scheduled runs are ordinary runs.** They go through the run service and queue with `trigger: schedule` and the schedule's id and name, appear in Runs and stream live. Each schedule keeps its newest `keepRuns` runs plus failed ones for `keepFailedDays`, so a one-minute schedule can't push people's runs out of the history.
- **Run now is a manual run of the schedule.** It is tagged with the schedule, never alerts and never moves the alert state, because someone is already looking.

## Alternatives considered
- **A timer per schedule (setTimeout or croner's own jobs).** Every edit must cancel and re-arm the timer, a restart must rebuild them all, and two processes each fire their own copy. Stitch used croner only to compute times; we keep that.
- **A leader lock** (one process holds an advisory lock and ticks). It also prevents double runs, but needs a lock lifetime, a hand-over when the leader dies, and real Postgres in tests. The compare-and-set needs none of them and works on PGlite.
- **Planning the next run from the due time.** After downtime, every missed time would come due at once.

## Consequences
- A run can start up to one tick (5 s by default) after its time.
- Two processes both tick, which costs a few extra queries; each claim still has one winner.
- Replicas sharing one database for long aren't supported yet: on start-up a process marks every run still going as interrupted, a run another process is working on included. Running replicas needs a heartbeat per run first.
- A crash at the wrong moment loses a run instead of repeating it. For tests, a missing run is visible in the history; a duplicate one could alert twice.
