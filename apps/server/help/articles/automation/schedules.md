---
id: schedules
title: Schedule a test or suite
summary: Run a test, workflow or suite on a timetable, on an environment you choose.
collection: automation
type: how-to
order: 1
keywords: [schedule, cron, nightly, timetable, recurring, every day, time zone, run automatically, run now]
related: [cron-studio, alerts, suites]
---
A schedule runs a test case, workflow or suite at set times, and can tell your team when it starts failing.

## Create a schedule

1. Go to **Automation** and choose **New schedule**.
2. Give it a **Name**, pick the **Kind** and what to run, and the **Environment**.
3. Choose when it runs (below).
4. Pick the alert channels, and choose **Save schedule**. Runvey says when the first run is.

If the environment is marked production, Runvey asks first.

## Choose when it runs

Pick a preset, such as **Every hour** or **Weekdays at 09:00**, or **Custom** to type a **Cron expression**: five fields, for minute, hour, day of month, month and day of week. For example `0 9 * * 1-5` is 09:00 on weekdays. A schedule runs at most once a minute.

The **Time zone** starts at your browser's; times follow its daylight-saving changes. **Next 5 runs** shows when it will run. **Open Cron Studio** builds and explains an expression; see [Cron Studio](/help/cron-studio).

## When runs overlap or are missed

- If a run is due while the previous one is still going: **Skip this run**, or **Run it after** (at most one waits).
- If Runvey wasn't running when runs were due: **Skip missed runs**, or **Run once when Runvey is back**.

Skipped and missed runs are listed in the schedule's history.

## Run now, pause and delete

**Run now** starts a run straight away; it never sends alerts. Turn a schedule off to pause it, and on again to plan its next run. Deleting a schedule keeps its runs in **Runs**.

## Keep fewer runs

**Runs to keep** and **Days to keep failed runs** remove this schedule's older runs. Runs started by hand aren't affected.
