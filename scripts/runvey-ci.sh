#!/usr/bin/env bash
# Run a Runvey suite, workflow or test case from a CI pipeline, wait for it, and exit non-zero when
# it fails.
#
#   RUNVEY_URL=https://runvey.example.com RUNVEY_TOKEN=rv_pat_… \
#     ./runvey-ci.sh suite "Smoke" --env Staging --junit runvey-junit.xml
#
# Needs bash, curl and jq. Create a token in Runvey (Automation → CI, scope "run"), keep it in your
# CI's secret store and pass it in the RUNVEY_TOKEN environment variable. Never put it on the
# command line, where other processes on the machine can read it; this script passes it to curl in
# a header file for the same reason.
#
# Exit status:
#   0  the run passed
#   1  tests failed or errored
#   2  it could not run: bad token, unknown name, network, or the run was cancelled
#   3  gave up waiting (--timeout); the run itself keeps going in Runvey
set -uo pipefail

usage() {
  cat >&2 <<USAGE
Usage: RUNVEY_URL=… RUNVEY_TOKEN=… $0 <suite|workflow|test-case> <name> [options]

Options:
  --env <name>         Environment to run against, by name.
  --junit <file>       Write the results as JUnit XML, for your CI's test report.
  --timeout <seconds>  Stop waiting after this long (default 1800).
  --id                 <name> is an id, not a name.

Environment:
  RUNVEY_URL           Where Runvey is, e.g. https://runvey.example.com (required).
  RUNVEY_TOKEN         An API token with the run scope (required).
  RUNVEY_CURL_OPTS     Extra curl options, e.g. "--cacert /etc/ssl/company-ca.pem".
USAGE
  exit 2
}

[ $# -ge 2 ] || usage
KIND="$1"; NAME="$2"; shift 2
ENV_NAME=""; JUNIT=""; TIMEOUT=1800; BY_ID=0
needs_value() { [ $# -ge 2 ] || { echo "$1 needs a value." >&2; usage; }; }
while [ $# -gt 0 ]; do
  case "$1" in
    --env|--junit|--timeout) needs_value "$@" ;;
  esac
  case "$1" in
    --env) ENV_NAME="${2:-}"; shift 2 ;;
    --junit) JUNIT="${2:-}"; shift 2 ;;
    --timeout) TIMEOUT="${2:-}"; shift 2 ;;
    --id) BY_ID=1; shift ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1" >&2; usage ;;
  esac
done
case "$KIND" in
  suite|workflow|test-case) ;;
  testcase) KIND=test-case ;;
  *) echo "The first argument must be suite, workflow or test-case." >&2; usage ;;
esac
case "$TIMEOUT" in ''|*[!0-9]*) echo "--timeout must be a whole number of seconds." >&2; exit 2 ;; esac
[ -n "${RUNVEY_URL:-}" ] || { echo "Set RUNVEY_URL, e.g. https://runvey.example.com." >&2; exit 2; }
[ -n "${RUNVEY_TOKEN:-}" ] || { echo "Set RUNVEY_TOKEN to an API token with the run scope." >&2; exit 2; }
command -v jq >/dev/null 2>&1 || { echo "This script needs jq." >&2; exit 2; }
command -v curl >/dev/null 2>&1 || { echo "This script needs curl." >&2; exit 2; }
BASE="${RUNVEY_URL%/}"
case "$BASE" in
  http://localhost*|http://127.0.0.1*|http://\[::1\]*) ;;
  http://*) echo "Warning: RUNVEY_URL uses http://, so the token travels unencrypted. Use https:// unless this network is trusted." >&2 ;;
esac
# Split on whitespace only: an option value such as '*' must not be expanded as a file name.
read -r -a CURL_EXTRA <<< "${RUNVEY_CURL_OPTS:-}"

BODY_FILE="$(mktemp)"; HEADERS="$(mktemp)"; chmod 600 "$HEADERS"
trap 'rm -f "$BODY_FILE" "$HEADERS"' EXIT
printf 'Authorization: Bearer %s\n' "$RUNVEY_TOKEN" > "$HEADERS"

# api <method> <path> [json] → the body in $BODY_FILE, the HTTP status in $STATUS.
api() {
  local method="$1" path="$2" body="${3:-}"
  local args=(-sS -o "$BODY_FILE" -w '%{http_code}' -X "$method" -H "@$HEADERS")
  [ ${#CURL_EXTRA[@]} -gt 0 ] && args+=("${CURL_EXTRA[@]}")
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' --data-binary "$body")
  STATUS="$(curl "${args[@]}" "$BASE$path" 2>&1)" || { echo "Could not reach $BASE: $STATUS" >&2; return 1; }
}
api_error() {
  echo "Runvey answered HTTP $STATUS: $(jq -r '.error.message // .' "$BODY_FILE" 2>/dev/null | head -c 500)" >&2
}

KEY=name; [ "$BY_ID" = 1 ] && KEY=id
REQUEST="$(jq -n --arg kind "$KIND" --arg key "$KEY" --arg value "$NAME" --arg env "$ENV_NAME" \
  '{target: ({kind: $kind} + {($key): $value})} + (if $env != "" then {environment: {name: $env}} else {} end)')"

api POST /api/ci/runs "$REQUEST" || exit 2
[ "$STATUS" = 202 ] || { api_error; exit 2; }
RUN_ID="$(jq -r .id "$BODY_FILE")"
echo "Started $KIND \"$NAME\" as run $RUN_ID${ENV_NAME:+ on $ENV_NAME}"

DEADLINE=$(( $(date +%s) + TIMEOUT ))
while :; do
  # Each request waits up to 50 s (the answer comes the moment the run finishes), never past the deadline.
  LEFT=$(( DEADLINE - $(date +%s) )); WAIT=$(( LEFT < 50 ? LEFT : 50 )); [ "$WAIT" -ge 0 ] || WAIT=0
  api GET "/api/ci/runs/$RUN_ID?wait=$WAIT" || exit 2
  [ "$STATUS" = 200 ] || { api_error; exit 2; }
  [ "$(jq -r .finished "$BODY_FILE")" = true ] && break
  if [ "$(date +%s)" -ge "$DEADLINE" ]; then
    echo "Gave up after ${TIMEOUT}s; run $RUN_ID is still $(jq -r .status "$BODY_FILE") in Runvey." >&2
    exit 3
  fi
done

RESULT="$(cat "$BODY_FILE")"
FINAL="$(jq -r .status <<<"$RESULT")"
echo "Finished: $FINAL, $(jq -r '"\(.counts.passed)/\(.counts.total) passed, \(.counts.failed) failed, \(.counts.skipped) skipped in \((.durationMs // 0) / 1000 | floor) s"' <<<"$RESULT")"
FAILURE="$(jq -r 'if .failure then "First failure: \(.failure.stepName): \(.failure.message)" else empty end' <<<"$RESULT")"
[ -n "$FAILURE" ] && echo "$FAILURE"
echo "Details: $(jq -r .runUrl <<<"$RESULT")"

if [ -n "$JUNIT" ]; then
  if api GET "/api/ci/runs/$RUN_ID/junit" && [ "$STATUS" = 200 ]; then
    cp "$BODY_FILE" "$JUNIT" && echo "JUnit written to $JUNIT"
  else
    echo "Could not fetch the JUnit report." >&2
  fi
fi

case "$FINAL" in
  passed) exit 0 ;;
  cancelled) echo "The run was cancelled: this is not a test failure." >&2; exit 2 ;;
  *) exit 1 ;;
esac
