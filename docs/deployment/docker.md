# Run Runvey in Docker

Runvey ships as one container image. The image holds the API server and the web app, and listens on port 4000. It stores its data in Postgres 16 or newer; the Compose file runs one for you.

> **Before the first release** no image is published yet. Build it from this repository with the commands below. From the first release on, `ghcr.io/jubin-techwiz/runvey` carries a tag for each version and `latest`.

## Run it

With Docker Compose, from the repository root. First give the database a password, once:

```sh
echo "RUNVEY_DB_PASSWORD=$(openssl rand -hex 24)" > deploy/.env
docker compose -f deploy/docker-compose.yml up -d --build
```

Keep `deploy/.env`: the database volume only opens with that password. Git ignores the file.

Open <http://localhost:4000>. The Compose file publishes the port on the loopback address only, so other machines can't reach Runvey until you put a reverse proxy in front of it (see [Security defaults](#security-defaults)). To check that it is healthy:

```sh
curl http://localhost:4000/api/health   # liveness: the process runs
# {"status":"ok","version":"0.1.0","uptimeSeconds":12}
curl http://localhost:4000/api/ready    # readiness: the database answers
# {"status":"ready","checks":{"database":"up","browser":"ready"}}
```

Point load balancers and orchestrator readiness probes at `/api/ready`, and liveness probes at `/api/health`. `checks.browser` is `ready`, `not-installed` or `unavailable`. A missing browser doesn't make Runvey not ready: API tests still run, and only browser steps fail.

### Create the owner account

A new Runvey has no accounts. Its log shows a one-time setup code:

```sh
docker compose -f deploy/docker-compose.yml logs runvey | grep "Setup code"
```

Open Runvey, enter the code, and choose the owner's username and password (at least 12 characters). A new code is shown each time the server starts until the owner exists, and none after that.

Without Compose, against a Postgres you already run:

```sh
docker build -t runvey:local .
docker run -d --name runvey -p 127.0.0.1:4000:4000 --restart unless-stopped \
  -e DATABASE_URL=postgres://runvey:PASSWORD@db.internal:5432/runvey \
  -v runvey-data:/data -e RUNVEY_DATA_DIR=/data \
  runvey:local
```

To try Runvey without Postgres, use `-e DATABASE_URL=pglite:memory`. That embedded database lives in memory and is lost when the container stops, so never use it for real data.

## Change the port

The container always listens on 4000 inside. Change the **host** side of the port mapping:

```yaml
# deploy/docker-compose.yml
    ports:
      - "127.0.0.1:8080:4000"   # Runvey on http://localhost:8080
```

or `docker run -p 127.0.0.1:8080:4000 …`.

To listen on a different port inside the container, for example behind a proxy that expects one, set `PORT` and map to it:

```sh
docker run -d -e PORT=5000 -p 127.0.0.1:5000:5000 runvey:local
```

The built-in health check always calls port 4000, so it reports unhealthy if you change `PORT`. Change the port mapping instead where you can.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4000` | Port the server listens on inside the container. |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info` or `debug`. Logs are JSON on standard output. |
| `SERVE_WEB` | `true` in the image | Serve the web app as well as the API. |
| `DATABASE_URL` | required | `postgres://user:password@host:5432/database`. Add `?sslmode=require` for a database across a network. `pglite:memory` runs an embedded, throwaway database for trying Runvey. |
| `RUNVEY_DATA_DIR` | `/data` in the image (`./data` from source) | Files kept outside the database. Mount a volume here and back it up with the database. |
| `RUNVEY_BLOCK_PRIVATE_NETWORKS` | `false` | `true` stops Runvey from sending requests to localhost and private networks (10.x, 172.16–31.x, 192.168.x, 100.64/10, fc00::/7). Turn it on when people you don't fully trust can write tests. Cloud-metadata and link-local addresses are always refused. |
| `RUNVEY_ALLOWED_PRIVATE_HOSTS` | empty | Comma-separated host names that may still reach private addresses while they are blocked, for example `staging.internal,*.corp.example`. |
| `RUNVEY_MAX_RESPONSE_MB` | `25` | Largest response body Runvey reads from an API under test. Assertions and extracts see all of it; a run stores at most 1 MiB of each body and marks the rest as cut. |
| `RUNVEY_MAX_CONCURRENT_RUNS` | `4` | Runs that execute at once (1–32). Others wait in order, shown as Queued. |
| `RUNVEY_RUN_MAX_STEPS` | `2000` | Steps one run may execute, nested workflows' steps included (1–20000). A run that reaches it stops with an error step. |
| `RUNVEY_RUN_MAX_DEPTH` | `10` | How deep workflows may nest inside each other (1–50). |
| `RUNVEY_RUN_MAX_SECONDS` | `1800` | Longest a run may take, in seconds (10–86400). Waits in "Poll until" count. |
| `RUNVEY_RUN_HISTORY_LIMIT` | `1000` | Finished runs kept per workspace (50–100000). The oldest are deleted, with their steps and a suite's member runs. |
| `RUNVEY_RUN_MAX_STORED_MB` | `50` | The most step data one run stores (5–2000). Past it, later steps are stored without request and response bodies, and say so. |
| `RUNVEY_BROWSER_SANDBOX` | `auto` | Chromium's sandbox for browser steps. `auto` uses it when the host allows and otherwise runs without it, with a warning in the log. `on` refuses browser steps without it. `off` never uses it. See [The browser sandbox](#the-browser-sandbox). |
| `RUNVEY_MAX_BROWSER_SESSIONS` | `4` | Runs that may have a browser open at once (1–32). Each takes roughly 150–300 MB. Others wait in order. |
| `RUNVEY_BROWSER_TIMEOUT_MS` | `30000` | How long a browser action waits by default, in milliseconds (1000–300000). A step's settings can change it. |
| `RUNVEY_ENCRYPTION_KEY_FILE` | unset | File holding the 64-hex-character key that encrypts stored secrets. Preferred: mount it read-only from a secret store, outside the data volume. |
| `RUNVEY_ENCRYPTION_KEY` | unset | The same key as a variable, if you can't mount a file. |
| `RUNVEY_ENCRYPTION_KEY_PREV` | empty | Comma-separated retired keys that can still decrypt, while you rotate. |
| `RUNVEY_PUBLIC_URL` | unset | The address people open Runvey at, for example `https://runvey.example.com`. Requests from it are always accepted, even if your proxy rewrites the `Host` header. Alerts link to runs and schedules at this address; without it they carry no links. |
| `RUNVEY_TRUST_PROXY` | `false` | Set when a reverse proxy sits in front of Runvey: `true`, the number of proxies, or their addresses (`10.0.0.0/8,loopback`). Runvey then reads the client address and HTTPS from `X-Forwarded-*` headers. Never set it without a proxy: clients could fake those headers. |
| `RUNVEY_SECURE_COOKIES` | `auto` | `auto` marks the session cookie Secure on HTTPS requests. `true` always does, which is what you want behind a TLS proxy. `false` never does. |
| `RUNVEY_SESSION_IDLE_MINUTES` | `720` | Sign out after this long without activity. |
| `RUNVEY_SESSION_MAX_DAYS` | `7` | Sign out after this long, active or not. |
| `RUNVEY_SCHEDULER` | `on` | `off` stops schedules from starting by themselves (Run now still works). Run one Runvey process per database: one that starts marks the runs still going as interrupted, another process's included. |
| `RUNVEY_SCHEDULER_TICK_SECONDS` | `5` | How often the scheduler looks for due schedules (1–60). A run can start up to this long after its time. |
| `RUNVEY_SCHEDULE_MISSED_AFTER_SECONDS` | `60` | A run due longer ago than this when Runvey looks counts as missed (10–3600), and the schedule's catch-up setting decides what happens. |
| `RUNVEY_SMTP_HOST` | unset | SMTP server for email alerts. Without it and `RUNVEY_SMTP_FROM`, email channels can't be created. |
| `RUNVEY_SMTP_PORT` | `587` | Its port. |
| `RUNVEY_SMTP_SECURE` | port is 465 | `true` for TLS from the start (port 465); `false` upgrades with STARTTLS; with `RUNVEY_SMTP_USER` set, Runvey won't send unless the server offers it. |
| `RUNVEY_SMTP_USER` | unset | The account to sign in with, if the server needs one. |
| `RUNVEY_SMTP_PASSWORD_FILE` | unset | File holding its password. Preferred over `RUNVEY_SMTP_PASSWORD`. |
| `RUNVEY_SMTP_PASSWORD` | unset | The same password as a variable. |
| `RUNVEY_SMTP_FROM` | unset | The sender address of alert emails, for example `Runvey <runvey@example.com>`. |

## The browser sandbox

Browser steps open pages that run code you didn't write, so Runvey runs Chromium inside its own sandbox where the host allows it. Every connection the browser makes goes through Runvey's network guard, the same as API steps.

The sandbox creates Linux namespaces and a chroot for each page. Docker's default seccomp profile allows those only to containers with `CAP_SYS_ADMIN` and `CAP_SYS_CHROOT`, and Runvey drops every capability. The Compose file uses `deploy/seccomp-chromium.json` instead: Docker's default profile plus `chroot`, `clone`, `setns` and `unshare`. With `docker run`, add:

```sh
--security-opt seccomp=deploy/seccomp-chromium.json
```

On Kubernetes, copy the file to each node's seccomp directory and set it as a `Localhost` profile in the pod's `securityContext`.

Without the profile, or on hosts that switch off unprivileged user namespaces (Ubuntu 24.04's AppArmor rule, for example), the default `auto` runs Chromium without its sandbox and logs a warning that begins "Chromium's sandbox could not start here". The network guard still applies. Set `RUNVEY_BROWSER_SANDBOX=on` to refuse browser steps instead.

Browser steps' screenshots are JPEG files in `RUNVEY_DATA_DIR/blobs`, at most 50 per step and 300 per run, and are deleted with their run (including when old runs are pruned). Back that directory up with the database. Screenshots can't be scrubbed the way text can. Runvey masks secrets in a step's network log, console and errors, but if a page shows a token on screen, the screenshot shows it too.

## The encryption key

Runvey encrypts every stored credential (environment variables, default headers, API source credentials) with AES-256-GCM. If you set neither `RUNVEY_ENCRYPTION_KEY_FILE` nor `RUNVEY_ENCRYPTION_KEY`, Runvey generates a key once in `RUNVEY_DATA_DIR/.encryption-key` and logs a warning. That protects database dumps, but not someone who can read both the database and the data volume.

**If you lose the key, stored secrets can't be recovered.** Back it up with the database, and keep it somewhere else. Runvey records which key encrypted its data and refuses to start with a different one, rather than silently creating a new key.

To make a key:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

To rotate: set the new key, put the old one in `RUNVEY_ENCRYPTION_KEY_PREV`, and restart. New and edited secrets use the new key; existing ones stay readable with the old key. Keep the old key listed until every secret has been saved again.

## Upgrade

Runvey follows semantic versioning. Read the [changelog](../../CHANGELOG.md) before a major version upgrade.

```sh
# Compose, using a published image
RUNVEY_TAG=0.2.0 docker compose -f deploy/docker-compose.yml pull
RUNVEY_TAG=0.2.0 docker compose -f deploy/docker-compose.yml up -d

# Compose, building from a newer checkout
git pull
docker compose -f deploy/docker-compose.yml up -d --build
```

Pin `RUNVEY_TAG` to a version in production. `latest` moves with every release.

Runvey upgrades its database schema itself when it starts: it applies any new migrations, in order, before it accepts requests. Migrations only move forward, so **back up before every upgrade** (below). To go back to an older version, restore the backup taken before the upgrade.

## Back up and restore

Back up the database and the data volume together.

```sh
# Database (Compose)
docker compose -f deploy/docker-compose.yml exec -T postgres \
  pg_dump -U runvey -d runvey --format=custom > runvey-$(date +%F).dump

# Restore into an empty database
docker compose -f deploy/docker-compose.yml exec -T postgres \
  pg_restore -U runvey -d runvey --clean --if-exists < runvey-2026-12-27.dump
```

Copy the `runvey-data` volume (`RUNVEY_DATA_DIR`) with your usual volume backup tool:

```sh
docker run --rm -v deploy_runvey-data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/runvey-data-$(date +%F).tgz -C /data .
```

(Compose prefixes volume names with the project name, `deploy` here; `docker volume ls` shows yours.)

**A database backup is useless without its encryption key.** If Runvey generated the key, it is the file `.encryption-key` in the data volume, so the volume backup above holds it. If you set `RUNVEY_ENCRYPTION_KEY_FILE` or `RUNVEY_ENCRYPTION_KEY`, keep a copy of that key with every backup. Restore a database with a different key and Runvey refuses to start; lose the key and every stored secret is gone for good. Store key and database backups apart, so that one stolen backup doesn't give away both.

## Security defaults

- The server runs as the unprivileged user `runvey` (uid 10001). The application files are owned by root and are read-only to that user.
- The Compose file also makes the container's filesystem read-only, drops all Linux capabilities and blocks privilege escalation. Keep these settings if you write your own Compose file or Kubernetes manifest.
- The image is built for `linux/amd64` and `linux/arm64`.
- The image includes Chromium for browser steps, which makes it large: about 1.6 GB unpacked (a local arm64 build), most of it Chromium and its libraries.
- Put Runvey behind a TLS-terminating reverse proxy before exposing it beyond your machine, and set `RUNVEY_PUBLIC_URL`, `RUNVEY_TRUST_PROXY` and `RUNVEY_SECURE_COOKIES=true`.
- Live views use a WebSocket at `/api/live/`. The proxy must pass WebSocket upgrades through (nginx: `proxy_http_version 1.1` with the `Upgrade` and `Connection` headers; Caddy does it by default) and allow idle connections of at least a minute.
- Runvey throttles failed sign-ins itself (per username and client address). Limit the overall request rate per client in that proxy, for example with nginx `limit_req` or the caddy-ratelimit plugin.
- Everyone signs in. Sessions are kept on the server and end on sign-out, password change, or after the idle and total limits. State-changing requests from other sites are refused. Details: [ADR-0008](../adr/0008-accounts-and-cookie-sessions.md).
