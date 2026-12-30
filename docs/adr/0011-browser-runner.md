# ADR-0011: Browser runner: one sandboxed Chromium, a context per run, egress through the proxy

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-30 |

## Context
M3a adds browser steps. A browser step opens pages that the test's author chooses, and those pages run JavaScript that nobody at Runvey wrote. Four forces shape how Runvey runs them:

- **The page is untrusted code on our server.** A page can try to reach the cloud metadata address, the database, or another service on the private network. It can do that with a redirect, `fetch`, a WebSocket or WebRTC, not only with the URL the step opens.
- **Chromium is the biggest attack surface in the image.** A renderer bug should land in Chromium's own sandbox, not in the server process.
- **Runs share one server.** One run's cookies, storage and open pages must never be visible to another run, and a few heavy runs must not exhaust memory.
- **Self-hosters run it everywhere:** Docker on a laptop, Kubernetes, hosts where user namespaces are switched off. A browser step that can't sandbox should still work, and the operator should be told.

## Decision
- **One launch site.** `launchChromium` is the only code that starts a browser. It runs full Chromium (`channel: 'chromium'`, new headless mode) at 1280×800. It is always headless; headed runs aren't offered.
- **Chromium's sandbox, set by `RUNVEY_BROWSER_SANDBOX`:**
  - `auto` (the default) tries the sandbox first. If Chromium refuses to start because the host can't sandbox, Runvey logs a warning once and runs without it.
  - `on` refuses to run browser steps without the sandbox.
  - `off` never tries it.
- **A seccomp profile that allows the sandbox.** Chromium's sandbox creates user, PID and network namespaces for each renderer and chroots it into an empty directory. Docker's default seccomp profile allows `clone`, `unshare` and `setns` with namespace flags only with `CAP_SYS_ADMIN`, and `chroot` only with `CAP_SYS_CHROOT`. Runvey drops every capability. `deploy/seccomp-chromium.json` is Docker's default profile (moby/profiles seccomp v0.1.0) plus one rule that allows those four calls. Nothing else is added. Without the capabilities, they only take effect inside a namespace the process created itself. `deploy/docker-compose.yml` uses the profile.
- **All traffic goes through the egress proxy.** The browser's only route out is the server's egress proxy, which checks each resolved address with the network guard (ADR-0007). That covers redirects, subresources, `fetch`, WebSockets and the lookup behind each one:
  - `--proxy-bypass-list=<-loopback>` stops Chromium sending `localhost` straight past the proxy;
  - WebRTC may use only proxied UDP (`disable_non_proxied_udp`), so it can't open its own connections;
  - non-web schemes (`file:`, `chrome:`, `ftp:` and the rest) are aborted in the context. The proxy stays the one place where addresses are checked.
- **One context per run.** A run gets a fresh browser context the first time one of its steps needs a browser. Every browser step in the run uses it, nested workflows' steps included, so a login in step 2 carries to step 5. The context closes when the run finishes, however it finishes. Contexts don't accept downloads or bad certificates, and they block service workers unless the run's first browser step allows them.
- **A limit on open contexts.** At most `RUNVEY_MAX_BROWSER_SESSIONS` contexts (default 4, range 1–32) are open at once. Others wait first in, first out, and cancelling a run takes it out of the queue. Recordings (M3a) have their own limit of 5, and each closes after 3 hours.
- **Live views over one WebSocket endpoint.** `/api/live/{runs|recordings}/:id?workspace=<id>` streams Chromium's own screencast (CDP `Page.startScreencast`: JPEG at quality 60, at most 1280 wide, every second frame) as binary messages, with JSON text messages for `waiting` (the run hasn't reached a browser step yet), `page` (the page shown, or its address, changed) and `ended`. The screencast runs only while someone watches, and it stops when the last viewer leaves. Express never sees WebSocket requests, so the endpoint repeats the API's checks itself:
  - a handshake from another site (its `Origin` isn't the server's own or `RUNVEY_PUBLIC_URL`) is refused with 403 before any socket opens;
  - without a signed-in session the socket closes with code 4401;
  - the viewer needs `read` (runs) or `write` (recordings) in the workspace named, and the object must belong to it. Anything else closes with 4404, the same as an id that doesn't exist;
  - the session and access are checked again every 15 seconds, so signing out, removal or deactivation ends the view. Run views are read-only: what a viewer sends is ignored.
- **Readiness reports the browser.** `/api/ready` adds `checks.browser`: `ready`, `not-installed` or `unavailable`. A missing browser doesn't make the server not ready: API tests still run, and browser steps say "Browser steps need Chromium, which isn't installed here."

## Alternatives considered
- **A browser per run.** Stronger isolation between runs, but every run pays for a Chromium start (about a second) and its memory (about 150 MB). Contexts are Chromium's own isolation boundary for cookies, storage and cache, and they are what Playwright recommends for parallel tests.
- **A separate browser container or service (for example browserless).** Better blast-radius isolation, but it adds a second image, a network hop and a credential between the two. It also makes "one container you can run" untrue. It stays an option for the hosted edition.
- **Address checks in the page's request routing instead of a proxy.** Playwright's `route` doesn't see WebSocket handshakes or WebRTC, and it runs after Chromium has already resolved the host. The proxy sees every connection at the address it actually goes to.
- **Running with `--no-sandbox` always.** Simplest, and common in container images, but it leaves a renderer bug one step from the server process. `auto` gives the sandbox wherever the host allows it.
- **`CAP_SYS_ADMIN` or `--privileged` instead of a seccomp profile.** Both give far more than the four calls Chromium needs.
- **Server-sent events for the live view, like run events.** SSE carries text only, so each frame would grow by a third as base64, and the recorder (M3a) needs input going the other way. One WebSocket endpoint serves both.
- **Headed runs with a virtual display (Stitch did this).** Headed runs exist for watching a test run; Runvey's live view streams screenshots instead. Headed runs also need Xvfb in the image.

## Consequences
- The image grows by Chromium and its libraries (roughly 400 MB). The server still starts without launching it, and Chromium starts on the first browser step.
- The browser runs the same Chromium version as the Playwright release the server is pinned to. Upgrading Playwright upgrades Chromium, and CI caches the browser per version.
- Operators who run their own containers need the seccomp profile, or they get a warning and an unsandboxed browser. Kubernetes users can set it as a `Localhost` seccomp profile.
- On hosts that stop unprivileged user namespaces (for example Ubuntu 24.04's AppArmor rule), `auto` runs without the sandbox and says so in the log. `on` fails those browser steps.
- Screenshots can't be scrubbed of secrets the way text can. A page that shows a token on screen shows it in the screenshot. The docs say so.
- Contexts are shared across a run's steps, so one browser step's state (cookies, open tabs) is visible to the next. That's intended. Tests that need a clean browser start a new run.
