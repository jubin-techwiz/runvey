---
id: html-ftl-viewer
title: HTML/FTL Viewer
summary: Preview HTML and FreeMarker email templates with sample data, at desktop, tablet and phone widths.
collection: tools
type: reference
order: 8
keywords: [html, ftl, freemarker, template, email template, preview, render, sample data]
related: [tools]
---
The HTML/FTL Viewer shows how an HTML page or a FreeMarker (FTL) email template looks, filled in with sample data.

## Preview a FreeMarker template

1. Paste the **Template**: HTML with FreeMarker such as `${customer.name}`.
2. Give sample **Data (JSON)**, such as `{"customer": {"name": "Sam"}}`.
3. The **Preview** updates as you type. Switch between desktop, tablet and phone widths.

The preview runs in a sealed frame: scripts don't run and nothing is loaded from elsewhere.

## Which FreeMarker it understands

It previews a subset of FreeMarker, enough for most email templates:

- `${…}` with `!` defaults and `??` checks;
- `<#if>`, `<#elseif>` and `<#else>`;
- `<#list items as item>`, with `?index`, `?has_next` and `<#else>`;
- `<#assign>` and `<#-- comments -->`;
- `?upper_case`, `?lower_case`, `?cap_first`, `?trim`, `?length`, `?html`, `?string`, `?c` and `?no_esc`.

Anything else is shown as text, with a warning naming it and its line. Values are HTML-escaped unless you use `?no_esc`.

## What isn't possible

- Macros, `<#include>`, `<#import>` and functions aren't run. Use FreeMarker itself for the final output.
