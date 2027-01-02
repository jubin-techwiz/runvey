# ADR-0021: Cron Studio explains and previews cron in the browser, and its schedule check is the server's rule

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2027-01-02 |

## Context
Schedules (ADR-0016) take a five-field cron expression in a time zone. People write them by hand, get them subtly wrong (day of month *or* day of week, daylight-saving gaps), and need to see when an expression will actually run. Spring's six-field expressions appear in the systems they test, too.

## Decision
- **In the browser, with no server call.** `croner` 11.2.1 (the server's version) computes the runs; `cronstrue` explains the expression in words. Validation names the field and its range ("Hour: 25 is out of range 0–23."); seven-field Quartz expressions are refused with a hint.
- **Two dialects:** Unix (5 fields) and Spring (6 fields, seconds first).
- **Next runs** in the chosen IANA zone and in UTC, 10 at a time, with the daylight-saving gap and overlap marked, computed by Runvey rather than read from the library.
- **"Works in Runvey schedules"** comes from `cronRuleProblem` in `packages/contracts`, the same pure rule the server's schedule validation uses. It takes the parsed expression, so contracts needn't depend on `croner`. Spring expressions get a no, and **Use in schedule** is disabled then.
- **Hand-off to schedules.** The schedule form opens Cron Studio with its expression and zone; **Use in schedule** writes both back.
- **State in the URL hash only** (`#e=…&tz=…&d=…`), so a link or a reload shows the same expression and nothing is stored.

## Alternatives considered
- **A server endpoint for previews.** Exact server parity, but a round trip per keystroke for a pure computation the browser can do with the same library.
- **Accepting Spring expressions in schedules.** Would widen ADR-0016's contract for little need; the badge says why instead.

## Consequences
- The badge and the server can't disagree about an expression: they run the same rule.
- Two new web dependencies (`croner`, `cronstrue`), pinned exactly.
