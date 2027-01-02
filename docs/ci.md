# Run Runvey from your CI pipeline

A pipeline can run a suite, workflow or test case in Runvey, wait for it, keep a JUnit report and fail the build when a test fails. It needs an API token and a small script.

## 1. Create a token

In Runvey, open **Automation → CI** and choose **Create token** (workspace owners and admins only).

- **Name** it after where it's used, such as `GitHub Actions · web app`, so you know what stops working if you revoke it.
- **Scope:** **Run** starts runs and reads their results; **Read** only reads them.
- **Allow runs on protected environments** only if the pipeline really must run on production.
- **Expires** in 30, 90 or 365 days, or never.

The token is shown **once**. Copy it into your CI system's secret store as **`RUNVEY_TOKEN`**. Never put it in a pipeline file or on a command line. Runvey keeps only a fingerprint, so a lost token can't be shown again: revoke it and create another.

A token works only on Runvey's CI API (`/api/ci`). It can't read environments or their secrets, change settings or create more tokens.

## 2. Run the script

`runvey-ci.sh` needs `bash`, `curl` and `jq`. Your Runvey serves it at `<your Runvey address>/api/ci/runvey-ci.sh`, and it's in this repository at `scripts/runvey-ci.sh`.

```sh
export RUNVEY_URL=https://runvey.example.com   # RUNVEY_TOKEN comes from the secret store
curl -fsSL "$RUNVEY_URL/api/ci/runvey-ci.sh" -o runvey-ci.sh
bash runvey-ci.sh suite 'Checkout smoke' --env 'Staging' --junit runvey-junit.xml
```

| Argument | Meaning |
|---|---|
| `suite`, `workflow` or `test-case` | What kind of test to run. |
| `<name>` | Its name in Runvey (or its id, with `--id`). |
| `--env <name>` | The environment to run on. Without it, a test or workflow uses its own environment and a suite runs with none. A suite's members all run on it, each API at that environment's URL for it (the CI tab says what the environment lacks). |
| `--junit <file>` | Write the results as JUnit XML, which most CI systems show as test results. |
| `--timeout <seconds>` | Stop waiting after this long (default 1800). The run itself keeps going in Runvey. |

| Variable | Meaning |
|---|---|
| `RUNVEY_URL` | Where your Runvey is (required). |
| `RUNVEY_TOKEN` | The API token (required). The script passes it to curl in a header file, never on a command line. |
| `RUNVEY_CURL_OPTS` | Extra curl options, such as `--cacert /etc/ssl/company-ca.pem`. |

### Exit status

| Code | Meaning |
|---|---|
| `0` | The run passed. |
| `1` | Tests failed or errored. |
| `2` | It couldn't run: a bad or revoked token, an unknown name, a network problem, or the run was cancelled. |
| `3` | It gave up waiting (`--timeout`). The run keeps going in Runvey. |

## 3. Snippets

**Automation → CI** builds these for the test and environment you pick. They all read the token from the `RUNVEY_TOKEN` secret.

### GitHub Actions

```yaml
- name: Run Runvey tests
  env:
    RUNVEY_URL: https://runvey.example.com
    RUNVEY_TOKEN: ${{ secrets.RUNVEY_TOKEN }}
  run: |
    curl -fsSL "$RUNVEY_URL/api/ci/runvey-ci.sh" -o runvey-ci.sh
    bash runvey-ci.sh suite 'Checkout smoke' --env 'Staging' --junit runvey-junit.xml
```

Add the token under **Settings → Secrets and variables → Actions** as `RUNVEY_TOKEN`.

### GitLab CI

```yaml
runvey:
  image: alpine:3
  variables:
    RUNVEY_URL: https://runvey.example.com
  before_script:
    - apk add --no-cache bash curl jq
  script:
    - curl -fsSL "$RUNVEY_URL/api/ci/runvey-ci.sh" -o runvey-ci.sh
    - bash runvey-ci.sh suite 'Checkout smoke' --env 'Staging' --junit runvey-junit.xml
  artifacts:
    when: always
    reports:
      junit: runvey-junit.xml
```

Add the token under **Settings → CI/CD → Variables** as a masked variable named `RUNVEY_TOKEN`.

## What you see in Runvey

Runs a pipeline starts appear in **Runs** as `CI · <token name>`, and **Origin → CI** lists only them. Runvey keeps the newest 200 CI runs per workspace, with failed ones kept longer. A workspace holds at most 50 waiting CI runs; past that the API answers 429 and the script exits 2.

Why tokens work this way: [ADR-0017](adr/0017-ci-api-tokens.md).
