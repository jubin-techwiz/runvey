---
id: environments-and-secrets
title: Environments and secrets
summary: How an environment says where each API and web app is, and how its variables and secrets reach a run.
collection: environments
type: concept
order: 1
keywords: [environment, secret, api key, password, token, base url, staging, production, variables, default headers, encrypted, keep secret]
related: [manage-environments, variables-and-extracts, record-a-browser-test]
---
An environment is a place you test, such as Local, QA, Staging or Production. The same test runs on any of them; the environment supplies the addresses, headers, variables and secrets.

## Addresses

- Each imported API can have its own **Base URL** in the environment.
- The **Fallback base URL** is used by every API that has no URL of its own here.
- **Web apps** name a site a browser step opens, such as `shop` for `https://qa.shop.example.com`. Steps write `{{shop}}/cart`, so one workflow runs on every environment that names `shop`.

The environment you pick in the top bar is used by tests that don't set their own.

## Variables

Variables are named values a test uses as `{{name}}`, such as `{{tenantId}}`. An environment has general variables and default headers, and each API can have its own headers and variables that go only to that API's address.

## Secrets

Tick **Secret** on a variable to keep an API key, password or token:

- It is encrypted in Runvey's database and never shown again after saving. To change it, choose **Replace** and type the new value; saving without replacing keeps it.
- It is masked in run results, logs and AI prompts.
- It is sent only to the environment's own API and web app addresses and its **Trusted hosts**, so a test can't send it somewhere else.

Put a token for one API on that API's row, not in the default headers, so other APIs never receive it.

## Production environments

Tick **Production environment** and Runvey shows a **Production** badge in the top bar and asks before every manual request or run. Schedules and CI tokens need extra confirmation to run on it.

## Who can change them

Environments are shared with the workspace's members. Viewers can use them but not change them. Only admins change where an environment's secrets may go.
