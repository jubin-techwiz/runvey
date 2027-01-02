---
id: selector-no-longer-matches
title: A selector no longer matches
summary: Fix an action whose selector stopped finding its element, and make selectors that last.
collection: browser-testing
type: troubleshooting
order: 4
keywords: [selector, selector failed, element not found, locator, fallback used, fix with ai, self-healing, broken selector]
related: [browser-step-failed, browser-steps]
---
When a page changes, a selector can stop finding its element and the action fails. Runvey gives you three ways back.

## A fallback was used

If the selector found nothing but a fallback did, the action passes and the run says **Fallback used**. Choose **Use this selector** to make the fallback the action's selector; the old one becomes a fallback. Runvey asks first, and then saves the workflow.

## Fix with AI

On the failed action, **Fix with AI** suggests selectors from the page as it was when the action failed, most likely to keep working first. **Use this selector** saves one; the old selector becomes a fallback. Then **Run again** to check. Needs AI to be set up.

## Fix it yourself

Open the workflow, select the browser step and edit the action's **Selector**. Check the failed run's screenshot to see what the page showed.

## Selectors that last

- Prefer roles and names, such as `role=button[name="Pay now"]`, or a test id, over long CSS paths.
- Avoid text that changes often, such as prices or dates.
- Add a fallback or two for important actions.
