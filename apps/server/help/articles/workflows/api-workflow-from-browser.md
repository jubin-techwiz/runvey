---
id: api-workflow-from-browser
title: Make an API workflow from a browser flow
summary: Turn the API calls a browser workflow's pages made into a workflow that calls them directly.
collection: workflows
type: how-to
order: 4
keywords: [api workflow, browser flow, network calls, capture, convert, har, faster tests]
related: [record-a-browser-test, workflows]
---
A browser test is realistic but slow. The calls its pages make to your API can become an API workflow that runs in seconds.

## Start

Choose one of:

- **Tests → New test → From a browser flow**, then **Pick a workflow** with a browser step;
- **API workflow from this step** on a browser step's result in a run;
- **API workflow from this flow** when saving a recording.

Then **Use its latest run** (quick, but stored bodies were cut at 50 KB) or **Run and capture** (runs it once and sees every call in full).

## Review the calls

The draft lists the **API calls** in order. For each one you can include or leave it out, move it, and edit its name, method, path, query, headers and body. Cookies are never copied. Calls to other hosts can be kept or dropped.

Values one call needs from another are linked automatically. A call marked **Changes data** isn't sent during a preview.

## Preview and create

**Preview run** sends the GET calls on the selected environment; **Run every call** sends all of them, after asking. Secrets typed for a preview stay in the page and are never saved; the workflow takes them from the environment's secret variables. Nothing is saved until you choose **Create workflow**.
