---
id: browser-step-failed
title: A browser step failed
summary: Find out why a browser action failed from its screenshot, console, network calls and error.
collection: browser-testing
type: troubleshooting
order: 3
keywords: [browser step failed, timeout, element not found, screenshot, console, network, flaky, troubleshoot]
related: [selector-no-longer-matches, read-a-run, browser-steps]
---
Open the failed run and select the browser step. Its result shows everything the browser saw.

## Look at the evidence

- **Actions**: each action's result and time. The failed one has the error.
- **Screenshots**: a failed action always takes one. Use the arrow keys to move through them.
- **Console**: what the page logged, errors included.
- **Network**: the calls the page made, with their status. A failing API call often explains a failing page.

## Common causes

| What you see | Likely cause | What to do |
|---|---|---|
| The element wasn't found | The page changed, or the selector is too fragile | See [A selector no longer matches](/help/selector-no-longer-matches). |
| A timeout on a page that loads slowly | The action ran before the page was ready | Add a **Wait for element** action, or raise the action's or step's timeout. |
| It passes when you try it but fails in runs | Timing | Use **Smart** pacing, and wait for an element's state rather than a fixed time. |
| The screenshot shows a sign-in page | A session didn't carry over, or a password is missing | Check the environment's secrets; the run stops at a password field with no value. |
| "Browser" errors on every step | The browser isn't available on the server | An admin can check `/api/ready`. API steps still run. |

## Ask AI

**Explain this failure** on the run sends the failed step's evidence to AI, with secrets removed, and suggests fixes you can apply (when AI is set up).
