# Runvey help articles

These files are the Help Center: the `?` sheet, `/help`, "For this page", ⌘K's help results and
the only source Ask AI answers from. They ship inside the server image, so help always matches the
running version and works with no AI and no internet.

## Layout

```
help/
├── collections.json           product areas, in display order
├── screens.json               app route → the articles shown first under "For this page"
└── articles/<collection>/<id>.md
```

## Add or change an article

1. Write it in `articles/<collection>/<id>.md`, following [STYLE.md](STYLE.md).
2. Start it with front matter:

   ```yaml
   ---
   id: schedules                # permanent: links and citations use it; "ask" is reserved
   title: Schedule a test or suite
   summary: Run tests on their own at set times.   # one sentence, shown in lists
   collection: automation       # a key from collections.json
   type: how-to                 # tutorial | how-to | concept | troubleshooting | reference
   order: 1                     # position in its collection (optional)
   keywords: [cron, nightly]    # extra words people search for (optional)
   related: [cron-studio]       # article ids shown under Related (optional)
   ---
   ```

3. Split the body into `##` sections. A section is what search finds and what Ask AI cites, so
   give each one a title that says what it answers.
4. Link to other articles as `[text](/help/<id>)` or `[text](/help/<id>#<section-anchor>)`.
   Anchors are the section title in lower case with spaces as hyphens.
5. If the article belongs to a screen, list it in `screens.json` under that route, written exactly
   as in `apps/web/src/routeTree.gen.ts`.
6. Run `pnpm --filter @runvey/server exec vitest run test/help` in the repository root. The checks
   fail on broken front matter, links, anchors, raw HTML, a screen with no article, an article
   nothing points to, and common questions that no longer find their article first.

A change people can see updates its article in the same pull request.
