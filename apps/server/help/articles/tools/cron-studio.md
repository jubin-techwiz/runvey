---
id: cron-studio
title: Cron Studio
summary: Build a cron expression, read it in plain words, and see exactly when it will run.
collection: tools
type: reference
order: 3
keywords: [cron, crontab, cron expression, explain cron, next runs, schedule, spring cron, quartz, time zone, daylight saving]
related: [tools, schedules]
---
Cron Studio explains and builds cron expressions, the five-field timetables schedules use.

## Explain a cron expression

Type an expression, such as `*/15 9-17 * * 1-5`. Runvey reads it back in plain words, and names any field that's wrong, such as "Hour: 25 is out of range 0–23."

When both day of month and day of week are set, cron runs when either matches, and Runvey says so.

## Build one

The **Builder** sets each field: every value, every so many, specific values, or a range. The expression updates as you go. Shortcuts such as `@daily` can only be edited as text.

## See when it runs

Pick a **Time zone**. **Next runs** lists the coming times in that zone, with UTC beside them. It marks times that don't exist as the clocks go forward, and times that happen twice as they go back. **Show 10 more** looks further ahead.

## Use it in a schedule

The badge says whether a Runvey schedule accepts the expression. **Use in schedule** puts it, with its time zone, into a new or open schedule. See [Schedule a test or suite](/help/schedules).

## Dialects

- **Unix (5 fields)**: minute, hour, day of month, month, day of week. Runvey schedules use this.
- **Spring (6 fields)**: seconds first. Cron Studio explains it, but schedules don't accept it.

Quartz expressions (7 fields, with a year) aren't supported.

The expression is kept in the page's address, so you can share a link to it.
