---
id: record-a-browser-test
title: Record a browser test
summary: Click through your web app in a live view while Runvey writes the steps, then review and save them.
collection: browser-testing
type: how-to
order: 1
keywords: [record, recorder, browser, ui test, end to end, e2e, click, live view, capture]
related: [browser-steps, api-workflow-from-browser, environments-and-secrets]
---
Runvey opens your page in its own browser on the server. You use it through the live view; each click, typed value and choice becomes an action.

## Record

1. Go to **Tests → New test → Record in browser**.
2. Pick an **Environment**. Typed values that match its variables become `{{variables}}`.
3. Enter the **Start URL**, the page the recording opens first.
4. Choose **Start recording** and use the page in the live view. Actions appear in the list beside it; remove any you don't want.
5. Choose **Stop recording**.

Whatever you type is captured, so record with a test account. A recording closes after 3 hours.

## Review

**Review the recording** walks through:

- **Variables**: typed values that look like variables. Set passwords in the environment as secrets.
- **Actions**: the steps, with their selectors. **Improve with AI** suggests tidier actions and steadier selectors (when AI is set up).
- **Extracts** and **Checks**: values to keep and checks to add, proposed from the page.
- **Save**: the workflow and step names, and how URLs are saved. **Save as web app** saves the site's address in the environment so the workflow runs on every environment; **Keep full URLs** keeps them as recorded.

## Save

**Save & run** creates the workflow and runs it. After saving, the recording and its typed values are deleted; the workflow keeps what it needs. To throw it away instead, discard it.

## What isn't possible

- Only Chromium is used, at 1280×800. Firefox, Safari and phone screens aren't available.
- Recording needs the browser to be installed on the Runvey server.
