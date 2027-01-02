# ADR-0020: Help articles ship with the product, are searched by keyword, and Ask AI answers only from them

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2027-01-02 |

## Context
People need to learn Runvey inside Runvey: for the page they're on, by searching, and by asking how to do something. Runvey is self-hosted and may run with no internet and no AI provider, so help can't live on a website or depend on a model. Versions differ between instances, so help must describe the version that is running.

Ask AI is also an attack surface: a question is untrusted text, and the answer reads as Runvey speaking. The earlier tool kept its Ask trustworthy by letting the model see only product documentation, so the worst a hostile question could do was get a poor answer.

A knowledge base of a team's own documents was considered for the same milestone.

## Decision
- **Articles ship with the server** as Markdown in `apps/server/help/` (front matter, `##` sections), copied into the image. The server loads and validates them at start-up and never throws: a bad article is skipped and logged. A test fails on any problem, on a screen without an article, an article nothing points to, a topic link to a missing section, and on a table of common questions that no longer find their article first.
- **`screens.json` maps routes to articles** ("For this page"), with route patterns as in `routeTree.gen.ts` and a tab where a page has tabs.
- **Keyword search (BM25) over sections**, built in memory at start-up, with title and keyword boosts and prefix matching on the last word. A section is the unit of search and of citation. Help reads are instance-wide (`user` level): they hold no workspace data.
- **Ask AI is its own endpoint** (`POST /ai/help/ask`, `read` level) and its own mode in the ✦ panel, separate from the assistant chat:
  - it searches first, and calls the model only when a section matched; otherwise it answers "not covered" with the closest articles, at no cost;
  - the prompt holds the top 6 sections, the screen's label, the version and the question with up to 6 earlier exchanges, as delimited untrusted input. No workspace data and no tools;
  - the answer must cite `[n]`; invented citation numbers are dropped, and a `NOT_COVERED` reply becomes the not-covered answer;
  - it goes through `runAi()` (ADR-0019) as feature `help-ask`, effort `low`, gated, redacted and counted; 20 questions per user per 15 minutes; nothing is stored.
- **What's new** reads `CHANGELOG.md` in the image: the latest 3 releases' features.
- **The knowledge base is its own milestone after M5**, kept apart from help: help describes Runvey; a knowledge base would hold a team's data and needs different access rules.

## Alternatives considered
- **Folding Ask into the assistant chat.** One place to ask, but product help mixes with page data, how-to questions land in saved conversations, and "only from the articles" can no longer be guaranteed.
- **Embeddings for search.** They need a provider with an embeddings model (Anthropic has none) for little gain on about 45 curated articles.
- **Help on a website.** Wrong for offline instances and for older versions.

## Consequences
- Help always matches the running version and works with no AI and no internet.
- A change people can see updates its article in the same pull request (`CONTRIBUTING.md`). The content test catches renamed routes and sections.
- Ask AI can only restate help text; questions about a person's own tests go to the assistant or Explain this failure.
