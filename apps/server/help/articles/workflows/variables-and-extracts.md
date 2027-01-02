---
id: variables-and-extracts
title: Variables and extracts
summary: How {{name}} values are filled in, and how a step saves a value from its response for later steps.
collection: workflows
type: concept
order: 2
keywords: [variable, extract, jsonpath, pass value, next step, chain, token, id, placeholder, double braces]
related: [workflows, environments-and-secrets, first-workflow]
---
A variable is a named value written as `{{name}}` in a URL, header or body. Runvey replaces it when the step runs.

## Pass a value from one step to the next

On a request step's **Extracts** tab, choose **Add extract**:

- **Save as variable**: a name such as `orderId`.
- **From JSONPath**: where the value is in the response, such as `$.id` or `$.items[0].sku`.

Later steps use it as `{{orderId}}`. After a run, each extract shows the value it saved last time.

A browser step can extract too: from a network response, the page's text, an input's value, the URL, a cookie or storage.

## Where values come from

When two places define the same name, the first in this list wins:

1. values set when the run starts, and extracts from earlier steps;
2. the workflow's own variables (**Settings**);
3. the environment's variables and secrets.

An environment can also name web apps, such as `{{shop}}` for `https://shop.example.com`.

## When a name isn't defined

Before a run, the environment check lists any `{{names}}` nothing defines. The run still starts; only the steps that need them fail.

## Secrets

A secret variable is kept encrypted and masked in run results. See [Environments and secrets](/help/environments-and-secrets#secrets).
