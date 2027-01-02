---
id: manage-environments
title: Add and edit environments
summary: Create an environment, give each API and web app its address, and set headers, variables and secrets.
collection: environments
type: how-to
order: 2
keywords: [add environment, edit environment, duplicate, delete environment, timeout, tls, trusted hosts, environment check]
related: [environments-and-secrets]
---
Environments live in **Settings → Environments**. The top bar's environment menu also has **Manage environments**.

## Add an environment

1. Choose **Add environment** and give it a **Name**.
2. Set a **Fallback base URL**, such as `https://staging.example.com`, and a **Base URL here** for any API that lives elsewhere.
3. Add **Web apps** for browser tests, and the variables and **Default headers** your tests need.
4. Choose **Create environment**.

See [Environments and secrets](/help/environments-and-secrets) for how each part is used.

## See where everything points

**Where each API and web app points** lists each API and web app across every environment: its own URL, **Uses fallback**, or **Not set** (requests to it fail there).

## More options

**More options** holds:

- **Request timeout (ms)**: empty for the 30-second default;
- **Trusted hosts**: more hosts this environment's secrets may go to, one per line;
- **Skip TLS certificate checks**: for test servers with self-signed certificates. Use it only where you must.

## Duplicate or delete

Duplicating copies an environment with **Production** turned off. Deleting removes its variables and secrets for everyone in the workspace, and can't be undone.

## Before a run

When you run a test, Runvey checks the environment and warns about an API with no URL, APIs sharing the fallback URL, or `{{names}}` nothing defines. You can still run it: only the steps that need them fail.
