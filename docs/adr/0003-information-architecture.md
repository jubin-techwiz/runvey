# ADR-0003: Five destinations, everything else one keystroke away

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
Runvey's predecessor grew one menu item per feature: 15 sidebar items and 44 routes, AI spread over three destinations, and three separate ideas of "a test". People found it cluttered and couldn't tell where things lived. QA engineers spend their day in one loop: see what failed, find out why, fix it, run it again, and add tests for new endpoints.

## Decision
- **The main navigation is exactly five items**, in this order: Home, Runs, Tests, APIs, Automation. Settings sits apart at the bottom.
  - **Home** shows what needs attention.
  - **Runs** holds every run: manual, scheduled, CI, suite and load test.
  - **Tests** is one library of workflows, test cases and suites.
  - **APIs** covers import, catalog, playground and spec-change review.
  - **Automation** holds schedules, CI and alerts.
- **These stay off the main menu, but are always one action away:**
  - the environment switcher in the top bar;
  - the AI assistant, a side panel on every page (⌘J / Ctrl+J);
  - the command palette (⌘K / Ctrl+K), for search, actions and the utilities;
  - Help and keyboard shortcuts (`?`).
- **Every object uses one of three page patterns:**
  - a list page: filters, a dense table, bulk actions;
  - a detail page: a header with actions, then tabs;
  - an editor: list and canvas views of the same steps, an inspector and a run bar.
- **Shortcuts:** `G` followed by a letter jumps to a destination (H, R, T, A, U, S). Single-key shortcuts never fire while typing in a field.
- **Phone width:** below 768px the sidebar becomes a Menu button that opens a drawer with the same items.
- **Any new top-level navigation item needs an ADR** that explains why it can't live inside one of the five.

## Alternatives considered
- **Group the old items under collapsible sections.** Rejected: the same 15 destinations, just hidden one level deeper.
- **A separate AI destination.** Rejected: AI is used inside tasks, such as writing assertions or explaining a failure, far more than in a standalone chat.

## Consequences
- Some features have to find a home inside a destination, for example load tests as "Run as load test" on a test.
- The command palette must stay fast and complete, because it's how people reach everything else.
