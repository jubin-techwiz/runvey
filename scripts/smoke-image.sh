#!/usr/bin/env bash
# Smoke-tests a built Runvey image: it must become healthy, answer /api/health
# and /api/ready (migrations applied), and serve the web app. Usage: scripts/smoke-image.sh <image>. Exit 0 or 1.
set -euo pipefail

image="${1:-}"
if [[ -z "$image" ]]; then
  echo "usage: scripts/smoke-image.sh <image>" >&2
  exit 1
fi
if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "smoke-image: image not found: $image" >&2
  exit 1
fi

name="runvey-smoke-$$"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() {
  echo "smoke-image: FAIL: $*" >&2
  echo "--- container logs ---" >&2
  docker logs "$name" >&2 || true
  exit 1
}

# Publish on a random loopback port so parallel runs and a local server don't clash.
# The embedded database keeps the smoke test self-contained; it still runs every migration.
docker run -d --name "$name" -e DATABASE_URL=pglite:memory -p 127.0.0.1::4000 "$image" >/dev/null
port="$(docker port "$name" 4000/tcp | head -n1 | awk -F: '{print $NF}')"
[[ -n "$port" ]] || fail "no published port"

status=""
for _ in $(seq 1 30); do
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$name")"
  [[ "$status" == "healthy" ]] && break
  [[ "$(docker inspect -f '{{.State.Running}}' "$name")" == "true" ]] || fail "container exited"
  sleep 1
done
[[ "$status" == "healthy" ]] || fail "not healthy after 30s (status: $status)"

base="http://127.0.0.1:${port}"
code="$(curl -s -o /dev/null -w '%{http_code}' "$base/api/health")"
[[ "$code" == "200" ]] || fail "/api/health returned $code"

code="$(curl -s -o /dev/null -w '%{http_code}' "$base/api/ready")"
[[ "$code" == "200" ]] || fail "/api/ready returned $code"

html="$(curl -s -H 'Accept: text/html' "$base/")"
grep -q 'id="root"' <<<"$html" || fail "/ did not return the web app"

user="$(docker exec "$name" id -u)"
[[ "$user" == "10001" ]] || fail "runs as uid $user, expected 10001"

echo "smoke-image: OK ($image healthy, health 200, ready 200, web served, uid 10001)"
