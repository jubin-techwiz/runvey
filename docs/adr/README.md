# Architecture decision records

Each record states a decision, why it was made and what it costs. Copy [template.md](template.md) for a new one and add it to the index.

| ADR | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-monorepo-and-contracts.md) | A pnpm monorepo, with request and response types defined once in `packages/contracts` | Accepted | 2026-12-27 |
| [0002](0002-theme-tokens.md) | Colours live only in theme tokens, checked for contrast in both themes | Accepted | 2026-12-27 |
| [0003](0003-information-architecture.md) | Five destinations in the main navigation; everything else one keystroke away | Accepted | 2026-12-27 |
| [0004](0004-open-core.md) | Open core: the AGPL core serves individuals and teams; paid editions (cloud, organisation features, services) live outside this repo | Accepted | 2026-12-27 |
| [0005](0005-postgres-and-drizzle.md) | Postgres 16+ is the only production database, reached through Drizzle; tests run on PGlite and on real Postgres | Accepted | 2026-12-27 |
| [0006](0006-workspace-isolation.md) | Workspace data is reached only through repositories that filter by the request's workspace and throw without one | Accepted | 2026-12-27 |
| [0007](0007-outbound-network-policy.md) | Every outbound connection is checked on its resolved address by one network guard; metadata addresses are always refused | Accepted | 2026-12-27 |
| [0008](0008-accounts-and-cookie-sessions.md) | Built-in accounts with server-side cookie sessions; first-run setup needs a code from the server log | Accepted | 2026-12-27 |
| [0009](0009-route-permission-table.md) | One table gives every API route a permission level; unlisted routes need instance admin and fail a test | Accepted | 2026-12-27 |
| [0010](0010-executor-and-run-records.md) | One executor runs every test kind through a step-type registry; runs are queued rows whose steps are masked before they are stored or streamed | Accepted | 2026-12-27 |
| [0011](0011-browser-runner.md) | One sandboxed Chromium per server, a context per run, and every browser connection through the egress proxy | Accepted | 2026-12-30 |
| [0012](0012-api-workflow-from-browser.md) | An API workflow from a browser flow is a draft built by rules, held in the browser, that never holds a secret | Accepted | 2026-12-30 |
| [0013](0013-live-views-over-websocket.md) | Live views use one WebSocket endpoint that repeats the API's access checks every 15 s and streams a screencast only while someone watches | Accepted | 2026-12-30 |
| [0014](0014-workflow-versions.md) | Every save that changes a workflow writes a numbered snapshot in the same transaction; restore writes an old one as a new version | Accepted | 2026-12-31 |
| [0015](0015-resume-from-failed-step.md) | A failed workflow run keeps its extracted values encrypted; a re-run from the failed step matches it by id and is refused when it can't be trusted | Accepted | 2026-12-31 |
| [0016](0016-scheduler.md) | Schedules fire from polling ticks that claim a due run by compare-and-set and plan the next run from now; unattended runs never use the header's environment | Accepted | 2026-12-31 |
| [0017](0017-ci-api-tokens.md) | A CI API token is stored as a hash, opens only `/api/ci`, has a read or run scope, and is checked on every request | Accepted | 2026-12-31 |
| [0018](0018-service-environments.md) | Each environment gives every API its own URL and names its web apps; the fallback stays ahead of an API's own URL, three credential records, and the gap check warns, never blocks | Accepted | 2027-01-02 |
| [0019](0019-ai-providers.md) | AI providers through the official Anthropic and OpenAI SDKs behind a narrow interface; every call is gated, redacted, bounded, delimited and validated on one path, and proposals apply only on a click | Accepted | 2027-01-02 |
| [0020](0020-help-center.md) | Help articles ship with the product, are searched by keyword per section, and Ask AI answers only from them in its own endpoint and panel mode; the knowledge base is a later milestone | Accepted | 2027-01-02 |
| [0021](0021-cron-studio.md) | Cron Studio explains and previews cron in the browser, and its "Works in Runvey schedules" badge is the server's own rule | Accepted | 2027-01-02 |
| [0022](0022-base64-tool.md) | Base64 works on bytes in the browser with no dependency; binary shows as hex, images only from `blob:` URLs | Accepted | 2027-01-02 |
| [0023](0023-diff-studio-json-repair.md) | Diff Studio compares text, JSON and JSON paths in the browser with a lossless parser, and repairs JSON locally; AI repair is deferred | Accepted | 2027-01-02 |
| [0024](0024-pdf-rendering.md) | PDFs are printed by the image's Chromium with JavaScript and the network off, taking a browser-session slot | Accepted | 2027-01-02 |
