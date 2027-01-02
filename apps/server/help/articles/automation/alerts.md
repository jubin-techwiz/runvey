---
id: alerts
title: Send alerts when a schedule fails
summary: Post to Slack or Microsoft Teams, call a webhook, or email people when a scheduled run fails.
collection: automation
type: how-to
order: 2
keywords: [alert, notify, notification, slack, teams, microsoft teams, webhook, email, channel, failing]
related: [schedules]
---
An alert channel is where a schedule sends its alerts. Add channels once, then pick them on each schedule.

## Add a channel

1. Go to **Automation → Alerts** and choose **Add channel**.
2. Give it a **Name** and pick the kind:
   - **Slack**: an incoming webhook for the channel; it starts with `https://hooks.slack.com/`.
   - **Microsoft Teams**: a workflow that posts to a channel when a webhook request is received.
   - **Webhook**: Runvey sends a POST with a JSON body to the address.
   - **Email**: up to a set number of **Recipients**, one address per line. The instance needs an email server set up.
3. Choose **Save channel**. Then **Send test** sends a sample alert with the saved settings, so you can check it arrives.

Webhook addresses are stored encrypted and never shown again; only the host is listed.

## Choose when a schedule alerts

On the schedule, pick the channels and when to send:

- **Once when it starts failing, and when it passes again** (after a number of failed runs in a row), or
- **After every failed run**.

Runs started with **Run now** never send alerts.

## Limits

A channel sends at most 30 messages in 10 minutes, and holds back the rest with a note. Alerts link to the run when the instance's public address is set.

## What isn't possible

- Alerts come only from schedules, not from runs started by hand or from CI.
