---
id: install
title: Install Runvey
summary: Run Runvey and its Postgres database with Docker, then create the owner account.
collection: getting-started
type: tutorial
order: 1
keywords: [docker, compose, setup, setup code, owner, postgres, self-hosted, port, upgrade, backup]
related: [first-test, workspaces]
---
Runvey runs on your own server as one container: the web app and the API server together, listening on port 4000. It keeps its data in Postgres 16 or newer.

## Start the containers

From a copy of the Runvey repository:

1. Give the database a password, once: `echo "RUNVEY_DB_PASSWORD=$(openssl rand -hex 24)" > deploy/.env`
2. Start Runvey and Postgres: `docker compose -f deploy/docker-compose.yml up -d --build`
3. Open `http://localhost:4000`.

Keep `deploy/.env`: the database only opens with that password. The Compose file publishes the port on your own machine only; put a reverse proxy in front of Runvey to open it to others.

## Create the owner account

A new Runvey has no accounts. Its log shows a one-time setup code:

`docker compose -f deploy/docker-compose.yml logs runvey | grep "Setup code"`

Enter the code on the page that opens, then choose the owner's username and a password of at least 12 characters. The owner is an instance admin: they can add AI providers and see every setting.

## Check that it is healthy

- `/api/health` answers while the process runs.
- `/api/ready` answers when the database is reachable, and says whether browser steps can run.

If the browser isn't available, API tests still run; only browser steps fail.

## Upgrade and back up

Back up the database and the data volume together, before every upgrade. Runvey updates its database itself when a new version starts, and these changes only move forward, so going back means restoring the backup. The repository's `docs/deployment/docker.md` lists every setting, such as the port, the encryption key and email for alerts.

## What isn't possible

- Runvey isn't offered as a hosted service; you run it yourself.
- One Runvey process per database. Two processes on the same database would both run schedules.
