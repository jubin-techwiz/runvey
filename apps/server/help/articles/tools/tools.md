---
id: tools
title: Tools in Runvey
summary: Open the built-in tools from ⌘K, and what each one keeps private.
collection: tools
type: concept
order: 1
keywords: [tools, utilities, command palette, cmd k, ctrl k, open tool, privacy]
related: [keyboard-shortcuts]
---
Runvey has small tools for everyday testing work. Press `⌘K` (`Ctrl+K` on Windows and Linux), type the tool's name and press `Enter`. It opens over the page you're on; closing it takes you back.

## The tools

- [Diff Studio](/help/diff-studio): compare text, code or JSON, and repair broken JSON.
- [Cron Studio](/help/cron-studio): build, explain and preview cron expressions.
- [Base64 Encoder / Decoder](/help/base64): encode and decode text and files.
- [Code Snippet Generator](/help/code-snippet-generator): turn a request into code.
- [Content Rewriter](/help/content-rewriter): rewrite text in another tone or length, with AI.
- [Document Converter](/help/document-converter): turn Markdown or HTML into a PDF or an HTML file.
- [HTML/FTL Viewer](/help/html-ftl-viewer): preview HTML and FreeMarker email templates.

## Share a tool

Each tool has its own address, such as `/tools/cron-studio`. Reloading the page or opening a shared link shows the tool on its own page. **Clear** empties the tool.

## What stays private

Most tools run in your browser: nothing you type is sent or saved. Two send text to Runvey's server to do their work, and say so:

- the Content Rewriter sends your text to the workspace's AI provider;
- the Document Converter sends the document to Runvey to make a PDF.

Neither keeps it.
