# ADR-0007: One outbound network policy, checked on the resolved address

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
Runvey's job is to send requests to URLs that people, imported definitions and AI output supply. Without a policy, anyone who can write a test can make the server fetch internal services, including cloud-metadata endpoints that hand out credentials (server-side request forgery, SSRF). Checking the URL text is not enough: a harmless-looking host name can resolve, redirect or later re-resolve (DNS rebinding) to a forbidden address.

## Decision
- One module, `security/net-guard.ts`, decides where Runvey may connect. It is built from settings once (`createNetGuard(policy)`) and passed to every feature that sends requests.
- **Always refused:** schemes other than http and https; cloud-metadata and link-local addresses; unspecified, multicast and reserved ranges, including IPv4 addresses inside IPv6 forms.
- **By policy:** localhost and private networks are allowed by default, because testing staging and local services is the main use. `RUNVEY_BLOCK_PRIVATE_NETWORKS=true` refuses them, except host names in `RUNVEY_ALLOWED_PRIVATE_HOSTS`.
- The check runs **at connect time on the resolved address**, through a custom DNS lookup on the HTTP agents, so every redirect hop is checked too. IP literals are checked before the request, because Node skips the lookup for them.
- The browser (from M3) is launched through a local **egress proxy** that resolves, checks and connects to the same address, so the browser can't bypass the policy with redirects or rebinding.
- Response bodies are capped (`RUNVEY_MAX_RESPONSE_MB`, 25 MB by default).
- User-written expressions run in QuickJS (WebAssembly) with time, memory and stack limits, and user-supplied regular expressions fall back to V8's linear-time engine on runaway backtracking. Neither can reach Node.

## Alternatives considered
- **A URL allowlist only:** misses redirects and rebinding.
- **Blocking private networks by default:** safer on shared clouds, but breaks the first thing most teams do (test a local or staging service). Teams that host Runvey for untrusted users turn it on.
- **Relying on the host's firewall:** good as a second layer, but most self-hosted installs don't configure one.

## Consequences
- Any new feature that makes outbound requests must use the guard's agents or `assertUrlResolvesSafely`; reviews check for raw `fetch` or `http.request`.
- IPv4 is preferred when a name has both address families, which can fail for IPv6-only hosts. Revisit if that becomes a real case.
