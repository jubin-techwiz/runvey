<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/logo-dark.svg">
    <img src="apps/web/public/logo.svg" alt="Runvey" height="40">
  </picture>
</h1>

Runvey is a self-hosted, open-source tool for end-to-end testing of APIs and the browser flows around them, with AI help.

> **Status:** early development, not ready for use yet. What works now: import an API from an OpenAPI, Swagger or Postman definition, browse and try its endpoints, build test cases, workflows and suites, run them against an environment with live progress, and see exactly why a run failed. Record a flow in a live browser, run it as a browser step with screenshots and self-healing selectors, and turn the API calls behind it into an API workflow. Edit a workflow on a canvas, compare and restore its earlier versions, re-run a failed workflow from its failed step, and send files in API requests. Run tests on a schedule with alerts to Slack, Microsoft Teams, a webhook or email, and start runs from CI with an API token. AI help comes later.

## Quick start

```bash
echo "RUNVEY_DB_PASSWORD=$(openssl rand -hex 24)" > deploy/.env   # once
docker compose -f deploy/docker-compose.yml up --build
# open http://localhost:4000 and enter the setup code from the log:
docker compose -f deploy/docker-compose.yml logs runvey | grep "Setup code"
```

This starts Runvey and its Postgres database. See [Run Runvey in Docker](docs/deployment/docker.md) for settings, backups and upgrades.

To run it from source for development, see [Run from source](CONTRIBUTING.md#run-from-source).

## Documentation

Start at [docs/README.md](docs/README.md). Decisions are recorded in [docs/adr](docs/adr/README.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Licence

Runvey is licensed under the [GNU Affero General Public License v3.0](LICENSE).

---

From Foundry App Studio
