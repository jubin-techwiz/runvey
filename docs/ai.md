# AI in Runvey

Runvey can use an AI model to help where you work:
- **Explain this failure**, on a failed run;
- **Fix with AI**, on a failed browser action;
- **Improve with AI**, when you save a recording;
- **Suggest assertions**, on a test case;
- **Review this workflow** and **Generate tests**, in the ✦ panel;
- a chat in the ✦ panel (⌘J or Ctrl+J) that knows the page you're on;
- **Ask AI**, the ✦ panel's Help mode, which answers how-to questions only from Runvey's help articles;
- the **Content Rewriter** tool in ⌘K.

An AI answer never changes a test by itself. Each one is a proposal that you apply with a click.

AI is off until an instance admin adds a provider. This page is for that admin.

## Add a provider

**Settings → AI → Add provider.** Pick a preset, check the base URL, type the key if the provider needs one, then:

1. **Load models** lists the provider's models. Each model shows what the provider reports: its context window, output limit, what it takes in (text, images), whether it supports structured output (answers held to a JSON Schema), and its price per million tokens, or Free. Models that can't chat (embedding, image and audio models) are hidden. Filter the list and pick a model, or type any model id in **Model**. Loading models costs nothing.
2. **Test connection** sends one short message and shows the reply time and tokens. A paid provider bills those few tokens.
3. **Save provider.** The first provider becomes the default, which every workspace uses.

The key is stored encrypted and never shown again. To replace it, type a new one. Editing a provider can Load models and Test connection with the saved key.

| Preset | Base URL | Key | What Load models shows |
|---|---|---|---|
| Anthropic (Claude) | default | required | Name, context window, output limit, image input. Prices aren't published in the API, so models read "Paid". |
| OpenAI | `https://api.openai.com/v1` | required | Model ids only |
| Google Gemini | Google's OpenAI-compatible endpoint | required | Model ids, and whatever else the endpoint reports |
| OpenRouter | `https://openrouter.ai/api/v1` | required | Name, context window, output limit, inputs and price; free models read "Free" |
| Ollama | `http://localhost:11434/v1` | none | Size and quantization (like "14.8B · Q4_K_M") and context window. Local models read "Free". Ollama's cloud models read "Runs on ollama.com" and show no price: they run on Ollama's servers. |
| OmniRoute | set by you | optional | What the server reports |
| Custom, OpenAI-compatible (vLLM, LM Studio, Azure OpenAI's v1 endpoint, …) | set by you | optional | What the server reports |

The default model for Anthropic is `claude-opus-5-5`. Pick a smaller model, such as `claude-haiku-5-5`, to lower cost. Runvey uses one model per provider, and asks each feature for more or less effort:

| Feature | Effort |
|---|---|
| Chat, Ask AI, Content Rewriter | low |
| Explain, fix selector, suggest assertions | medium |
| Review, generate tests, improve recording | high |

### Ollama in Docker

When Runvey runs in Docker and Ollama runs on the host, `localhost` inside the container is the container itself. Use `http://host.docker.internal:11434/v1` as the base URL. On Linux, start Runvey's container with `--add-host=host.docker.internal:host-gateway`.

Ollama cuts a prompt longer than its context length without an error, and the answer then misses part of the test. Set `OLLAMA_CONTEXT_LENGTH` to 16384 or more on the Ollama server for AI actions.

Provider traffic obeys the same outbound policy as test requests (see [ADR-0007](adr/0007-outbound-network-policy.md)). Private addresses are allowed by default; if you set `RUNVEY_BLOCK_PRIVATE_NETWORKS=true`, add the Ollama host to `RUNVEY_ALLOWED_PRIVATE_HOSTS`.

## What is sent to the provider

For each request, Runvey sends the provider a system prompt for the feature and the object it is about:

| Feature | What goes in the prompt |
|---|---|
| Explain this failure | The failing step: its request, the response status, headers and body, the failed assertions, the step's logs; for a browser step, the failed action, its selectors, console errors, failed network calls and the page snapshot; the previous passing run's result for that step, if any |
| Fix with AI | The failed action, its selector and fallbacks, and the page snapshot at the failure |
| Improve with AI | The recorded actions as they stand in the review; the passwords typed while recording are removed |
| Suggest assertions | The step's request and its last real response |
| Review this workflow | The workflow version's steps and settings |
| Generate tests | The endpoint's definition and examples, the names of the tests it already has, and the names (not values) of the environments' variables and web apps |
| Ask AI | The help sections search found for the question (at most 6), the page's label, the Runvey version, the question and up to 6 earlier questions and answers. Nothing from the workspace. If search finds nothing, no request is sent |
| Content Rewriter | The text to rewrite (at most 8 KB), the tone and the length |
| Chat | Your messages, and, unless you tick "Don't use this page", a summary of the page's object |

Before anything leaves, Runvey:
- **removes secrets**: values of names that look secret (`password`, `token`, `authorization`, …), every secret value stored in the workspace's environments and credentials, and text shaped like a JWT, a Bearer token, a private key or a cloud access key;
- **cuts long fields** to 16 KB for a body, 24 KB for a page snapshot and 200 lines for a log, and tells the model what was cut;
- **marks test content as data**, so text in a response body or page is analysed and not obeyed.

Redaction removes what Runvey knows or can recognise. A secret with an ordinary name and an unfamiliar shape can still be sent. If your tests carry data that must not leave your network, use a local model in Ollama (not one of its cloud models, which run on ollama.com).

## Limits and usage

- **Per workspace:** owners and admins can turn AI off for their workspace in **Settings → AI**. An instance admin can set a monthly token cap for each workspace; at the cap, AI stops for that workspace until the next month.
- **Usage:** each call records the feature, the model and its tokens. Settings → AI shows this month's usage by feature. Rows older than 13 months are deleted.
- **Timeouts:** a call fails after 30 seconds with no answer, or 5 minutes in all. You can stop any answer while it streams.
- **API tokens** (for CI) can't use AI.
- **Ask AI:** a question is at most 1,000 characters; each earlier answer sent with it is cut to 4 KB. Each person can ask 20 questions in 15 minutes. Questions and answers aren't stored; the conversation lives in the browser tab until **New question**.
- **Content Rewriter:** text up to 8 KB. Neither the text nor the result is stored.

Both count towards the workspace's monthly token cap, and Settings → AI lists them as **Ask AI (help)** and **Content Rewriter**.
