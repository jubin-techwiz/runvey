---
id: diff-studio
title: Diff Studio
summary: Compare text, code or JSON side by side, list JSON differences by path, and repair broken JSON.
collection: tools
type: reference
order: 2
keywords: [diff, compare, difference, json compare, compare responses, structural diff, repair json, format json, key order]
related: [tools, read-a-run]
---
Diff Studio compares two pieces of text. Open it from `⌘K`, or with **Compare…** on a step in a run to start from its response.

## Compare two JSON responses

Paste one response on each side. Choose a mode:

- **Text**: line by line, as written.
- **JSON**: both sides formatted the same way first, so only real changes show. **Ignore key order** sorts object keys before comparing.
- **Structural**: a list of **Differences** by JSONPath, such as `$.items[2].price`: added, removed or changed.

Both sides can be edited. **Format both** tidies them again. Large numbers are kept exactly as written, not rounded.

## Repair broken JSON

When a side isn't valid JSON, such as a log line with single quotes or trailing commas, choose **Repair**. Runvey lists each problem it fixed. **Apply** keeps the repaired text; **Discard** leaves it as it was. Repair runs in your browser.

## What isn't possible

- It compares two pieces at a time, not three or more.
- It doesn't compare files such as PDFs or images.
