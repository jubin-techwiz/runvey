---
id: code-snippet-generator
title: Code Snippet Generator
summary: Turn a request into code for curl, JavaScript, Python, Java, C# or Go.
collection: tools
type: reference
order: 5
keywords: [code snippet, curl, copy as curl, copy as code, javascript, fetch, python, requests, java, csharp, go, generate code]
related: [tools, try-a-request]
---
The Code Snippet Generator writes the code that sends a request.

## Make a snippet

Enter the **Method**, **URL**, **Headers** (one per line, as `Name: value`) and a **Body**, then pick a language:

- curl
- JavaScript (fetch)
- Python (requests)
- Java (HttpClient)
- C# (HttpClient)
- Go (net/http)

Copy the code from the **Snippet** box.

## Copy a request as code

**Copy as code** on an endpoint, or in a request editor, opens the tool with that request filled in, joined to the selected environment's base URL.

## Variables and secrets

`{{variables}}` stay as written in the snippet, and secrets are never filled in, so a snippet is safe to share. Replace them before running it.

## What isn't possible

- Form bodies with files aren't carried into snippets.
