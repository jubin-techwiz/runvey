---
id: ai-features
title: What AI does in Runvey
summary: Where AI helps, what it sends to the provider, and why it never changes a test by itself.
collection: ai
type: concept
order: 1
keywords: [ai, assistant, artificial intelligence, llm, explain failure, fix with ai, suggest assertions, generate tests, review workflow, chat, privacy, redaction]
related: [ask-ai, ai-settings, ai-unavailable]
---
Runvey can use an AI model where you work. AI is off until an instance admin adds a provider.

## Where AI helps

- **Explain this failure**, on a failed run.
- **Fix with AI**, on a failed browser action.
- **Improve with AI**, when you review a recording.
- **Suggest assertions**, on a test case.
- **Review this workflow** and **Generate tests**, in the AI assistant.
- A chat in the AI assistant (`⌘J`) that knows the page you're on.
- [Ask AI](/help/ask-ai), in help, and the [Content Rewriter](/help/content-rewriter) tool.

## Proposals, not changes

An AI answer never changes a test by itself. It is a proposal that applies only when you click **Apply**, **Accept**, **Add** or **Create**.

## What is sent

Each feature sends the provider what it is about, such as the failing step and its response, or the recorded actions. Before anything leaves, Runvey removes secrets: values with secret-looking names, every secret stored in the workspace, and text shaped like tokens or keys. Long fields are cut. In the chat, tick **Don't use this page** to leave the page out.

Redaction removes what Runvey knows or can recognise. If your test data must not leave your network, ask your admin for a local model.

## Chat history

Chats in the AI assistant are kept so you can go back to them; only you can see them. **Delete all** removes them. Ask AI keeps nothing.
