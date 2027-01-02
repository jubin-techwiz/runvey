---
id: browser-steps
title: Browser step actions and settings
summary: The actions a browser step can take, fallback selectors, and the step's settings.
collection: browser-testing
type: reference
order: 2
keywords: [browser step, actions, selector, fallback, click, fill, type, wait, screenshot, javascript, iframe, popup, pacing]
related: [record-a-browser-test, selector-no-longer-matches, browser-step-failed]
---
A browser step drives a real Chromium browser through a list of actions. Browser steps in one run share a window, so a sign-in carries over to the next step.

## Actions

Each action has a **Selector** for its element where it needs one:

- **Go to** a URL, such as `{{shop}}/cart`.
- **Click**, **Fill**, **Type** (with a delay between keys), **Choose in** a list, **Tick** or **Untick** a box.
- **Wait for element** (in a **State** such as visible or hidden), **Wait for page load**, **Wait for response** (whose URL contains some text), or **Wait** a number of milliseconds.
- **Wait for popup**, **Switch to popup** and **Close popup** for pages that open new windows.
- **Screenshot**: optionally of the whole page.
- **Run JavaScript**: runs in the page; what it returns is logged.

An action can run **In frame** (a CSS selector for an iframe) or **On page** (`main`, `last-popup`, or part of a page's URL). **Timeout (ms)** overrides the step's timeout, and **Keep going if this action fails** lets later actions run.

## Selectors and fallbacks

A selector finds the element, such as `role=button[name="Sign in"]` or `#email`. **Add fallback** adds up to five more: if the selector finds nothing, each fallback gets 2 seconds, in order. A click is never repeated once the element was found, so a form isn't sent twice.

## Extracts

An extract keeps a value for later steps: from a network response (part of its URL, and an optional JSONPath), the page's text, an input's value, the URL, a cookie or storage. See [Variables and extracts](/help/variables-and-extracts).

## Settings

- **Wait until**: when a page counts as loaded after **Go to**.
- **Action timeout (s)**: empty uses the server's default of 30 seconds.
- **Pacing**: **Smart** waits for the page to settle, **Natural** also pauses as long as the recording did, **Instant** doesn't wait.
- **Record network calls**, **Highlight each element**, and screenshots when the step passes or after every action.
- **Allow service workers**: off by default, so every request reaches the network and is recorded.

## What isn't possible

- Files can't be downloaded in a browser step.
- Screenshots are pictures: a secret shown on the page shows in them. Password fields show as dots.
