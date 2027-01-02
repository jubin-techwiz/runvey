---
id: first-workflow
title: Create your first workflow
summary: Chain two requests, passing a value from the first response to the second request.
collection: getting-started
type: tutorial
order: 3
keywords: [workflow, chain, steps, tutorial, sequence, multi-step]
related: [workflows, variables-and-extracts]
---
A workflow runs steps in order as one test. This tutorial creates an order and then reads it back.

## Create the workflow

1. Go to **Tests**, open **New test** and choose **Workflow**.
2. Give it a **Name** on the **Settings** tab.
3. On **Steps**, open **Add step** and choose **API request**.

## Add the first step

1. Pick an **Endpoint** such as `POST /orders`, or type the method and URL.
2. On the step's **Extracts** tab choose **Add extract**. Save as variable `orderId` from JSONPath `$.id`.

## Use the value in the next step

1. Add another **API request** step, such as `GET /orders/{{orderId}}`.
2. Add an assertion that `$.id` equals `{{orderId}}`.

`{{orderId}}` is replaced with the value the first step saved. See [Variables and extracts](/help/variables-and-extracts).

## Run it

Save, then choose **Run**. Each step shows as it runs. If a step fails, the steps after it are skipped unless the failed step is set to **Continue if this step fails**.
