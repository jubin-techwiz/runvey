---
id: ai-settings
title: Set up AI
summary: Add an AI provider, pick its model, and turn AI on or off for a workspace.
collection: ai
type: how-to
order: 3
keywords: [ai provider, settings ai, anthropic, claude, openai, openrouter, ollama, model, api key, token cap, usage, turn off ai]
related: [ai-features, ai-unavailable]
---
AI settings are in **Settings → AI**. Providers are for the whole instance; each workspace can turn AI off and see its usage.

## Add a provider

Instance admins only.

1. Choose **Add provider** and pick a preset: Anthropic (Claude), OpenAI, Google Gemini, OpenRouter, Ollama, or any OpenAI-compatible server.
2. Check the **Base URL** and type the **API key** if the provider needs one. Ollama doesn't.
3. **Load models** lists the provider's models with their context window and price. Pick one.
4. **Test connection** sends one short message. A paid provider bills the few tokens it uses.
5. Choose **Save provider**. The first provider becomes the default, which every workspace uses.

The key is stored encrypted and never shown again; type a new one to replace it. If Runvey runs in Docker and Ollama on the same machine, use `http://host.docker.internal:11434/v1`.

## Keep data on your network

Prompts go to the provider you choose, with secrets removed. If your tests carry data that must not leave your network, use a local model in Ollama.

## Turn AI on or off for a workspace

Owners and admins of a workspace can untick **Use AI in this workspace**. Its AI buttons then explain that AI is off.

## Usage and caps

**Usage this month** shows the tokens each feature used in this workspace. An instance admin can set a **Monthly token cap** for a workspace; at the cap, AI stops there until the next month.
