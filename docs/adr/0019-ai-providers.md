# ADR-0019: AI providers through the official SDKs behind a narrow interface, with every call on one guarded path

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2027-01-02 |

## Context
M4b adds AI to the task: explaining a failed run, fixing a broken selector, tidying a recording, suggesting assertions, reviewing a workflow, drafting tests for an endpoint, and a chat panel that knows the page. Runvey is self-hosted, so the instance admin chooses the provider: a hosted API with their key, a gateway such as OpenRouter, or a model running locally in Ollama.

Four forces shape the design:

- **Prompts carry test data.** Response bodies, page snapshots and logs come from the systems under test. They may hold secrets, and they are untrusted text that can try to instruct the model.
- **Claude's current request surface matters.** Effort, structured output through `output_config`, the server-side refusal fallback and cache breakpoints are provider-specific fields. A generic layer tends to lag behind them or hide them.
- **Provider traffic is outbound traffic.** It must obey the same network policy as test requests (ADR-0007): DNS pinning, private-network rules and no redirects.
- **Nothing the AI proposes may change a test by itself.** Every proposal is shown, and applies only on a click.

## Decision
- **Two adapters on official SDKs behind one interface** (`complete`, `stream`, `listModels`):
  - `anthropic` on `@anthropic-ai/sdk`;
  - `openai-compatible` on `openai` with a base URL, which covers OpenAI, Gemini's compatible endpoint, OpenRouter, Ollama, OmniRoute and custom servers.

  The presets are settings of these two adapters. Both SDKs take Runvey's streaming `guardedFetch`, built on NetGuard's agents, so every provider byte goes through the outbound policy.
- **Every call goes through `runAi()`**, in this order:
  1. gate: configured, enabled for the workspace, the caller's level, the monthly cap;
  2. build the feature's context through repositories;
  3. redact the final prompt text (sensitive names, every known secret value, and JWT, Bearer, PEM and cloud-key shapes);
  4. bound each field (16 KB a body, 24 KB a snapshot, 200 log lines), marking what was cut;
  5. delimit untrusted content in labelled blocks that the system prompt calls data;
  6. call the provider;
  7. validate the answer against the feature's zod schema, with one repair retry;
  8. drop references to steps or actions that don't exist, with a warning line;
  9. record one `ai_usage` row.
- **One model per provider; each feature sets its effort.** Chat is `low`; explain, fix selector and suggest assertions are `medium`; review, generate and improve are `high`. There is no cheap/expensive model pair, which keeps one prompt cache and follows current guidance to try the capable model at lower effort before building a cascade. The Anthropic preset defaults to `claude-opus-5-5`; the admin may pick any model the provider lists.
- **Claude's refusal fallback is on.** On the Anthropic API, requests send `fallbacks: "default"` with the `server-side-fallback-2026-07-01` beta, so a policy decline is retried on a suitable model within the same call. A final refusal becomes `ai_refused` ("The model declined this request."), with no retry loop.
- **Proposals, never edits.** An answer is a typed proposal. Applying one PATCHes the test with `expectedUpdatedAt`, so a change made elsewhere meanwhile gets 412 and the changed-elsewhere dialog instead of a silent overwrite. Free text is rendered by a safe Markdown renderer: no raw HTML, no images, and links shown with their address.
- **Models and connections are checked before saving.** `POST /api/instance/ai/probe/models` lists a provider's models with what it reports: name, context window, output limit, inputs and price per million tokens. It uses the settings as typed, and when editing, the saved key if no new one is typed. `POST /api/instance/ai/probe/message` sends one short message. Listing models is free; the test message is billed by a paid provider, and the form says so.
- **Tests never reach a provider.** `RUNVEY_AI_FAKE=1` swaps every provider for a scripted fake. The server refuses it when `NODE_ENV=production`. E2E runs script its answers through a file named by `RUNVEY_AI_FAKE_SCRIPT`.

## Alternatives considered
- **The Vercel AI SDK.** One API and good streaming helpers, but it would sit between Runvey and the Claude fields above, and it adds four or five packages.
- **Porting the earlier tool's nine hand-written providers.** The behaviour is known, but it is about two thousand lines of raw HTTP to carry.
- **Puter.** Dropped. It is billed to each end user's own Puter account from the browser, with no server key, so its traffic can't pass through the server-side redaction, usage record and egress policy.

## Consequences
- A new OpenAI-compatible provider is a preset: a base URL and whether it needs a key. A new wire format needs a third adapter.
- Prices come only from providers that publish them (OpenRouter). Anthropic's Models API reports limits and capabilities but not prices, so Claude models read "Paid" rather than numbers from a table that would go stale.
- **Metrics are deferred.** The spec's Prometheus counters (`runvey_ai_calls_total`, `runvey_ai_tokens_total`) wait for the `/metrics` endpoint, which isn't built yet. Until then, `ai_usage` rows are the record, and Settings → AI shows this month's usage per workspace.
- Redaction removes what Runvey knows or can recognise. A secret with an unremarkable name and an unfamiliar shape can still reach the provider. `docs/ai.md` says what is sent.
