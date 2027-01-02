# ADR-0024: PDFs are printed by the image's Chromium with JavaScript and the network off, inside the browser-session cap

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2027-01-02 |

## Context
The Document Converter turns Markdown or HTML into a PDF. The browser's print dialog can't offer a one-click download and its output depends on each person's browser and settings. The image already carries Chromium for browser steps (ADR-0011). A document is untrusted input: it could try to run script or reach internal addresses from the server.

## Decision
- **The browser builds the HTML** (Markdown rendered the same way as help; HTML sanitised by DOMPurify to an allow-list with no scripts, event handlers, iframes, forms or remote URLs; images only as `data:` URIs).
- **`POST /tools/pdf`** (`user` level, body up to 2 MB, 10 per user per minute) prints that HTML:
  - in its own context with **JavaScript off** and **every request aborted** (`context.route('**/*', abort)`), and a `meta refresh` removed before rendering;
  - with **no route out**. Request interception alone isn't enough: Chromium fetches `<link rel=prefetch>` and `rel=prerender` outside it. So the server removes every `<link>` tag (the browser's sanitiser already drops them), and the context's proxy is an address nothing listens on. Each of these two layers stops those loads on its own, and the test sends prefetch, prerender, preconnect, dns-prefetch and speculation rules;
  - **taking a session from the browser pool** (`RUNVEY_MAX_BROWSER_SESSIONS`), so exports can't starve test runs, and giving it back however the render ends;
  - with a 15-second timeout and A4 or Letter paper;
  - returning the PDF; nothing is kept.
- **Without Chromium**, the PDF option answers 503 with a plain message, and HTML export still works.

## Alternatives considered
- **The browser's print dialog.** No server, but no one-click download and inconsistent output.
- **A PDF library in Node.** A new dependency and a second layout engine that would render differently from the preview.

## Consequences
- A busy instance may make a PDF wait for a free browser slot.
- The server never fetches anything a document names, so remote images and fonts don't appear in PDFs.
