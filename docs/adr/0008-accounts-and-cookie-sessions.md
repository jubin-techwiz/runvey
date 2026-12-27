# ADR-0008: Built-in accounts and server-side cookie sessions

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context
Every Runvey instance holds credentials for the APIs it tests, so it must always know who is signed in. Teams self-host it, often without an identity provider, and the first person to open a new instance must not be just anyone who finds the URL. Single sign-on (OIDC, SAML) comes later, and it must fit beside this rather than replace it.

## Decision
- **Accounts live in Runvey's database.** Usernames and emails are unique regardless of case. Passwords are hashed with scrypt (N=2^17, r=8, p=1, as in the OWASP Password Storage Cheat Sheet), with the parameters stored in each hash so they can be raised later. Passwords need at least 12 characters and are checked against common and sequential passwords (NIST SP 800-63B: length over composition rules). No more than 2 hashes run at once, and at most 40 wait, so a burst of sign-ins can't exhaust memory.
- **First-run setup needs a code from the server log.** While no account exists, the server logs a 16-character setup code at startup. Creating the owner needs it, so finding the URL first is not enough. A database row makes setup succeed only once, even when two requests race.
- **Sessions are server-side.** The cookie `runvey_sid` holds a random 256-bit token. The database stores only its SHA-256. A session ends after 12 hours idle or 7 days in total (`RUNVEY_SESSION_IDLE_MINUTES`, `RUNVEY_SESSION_MAX_DAYS`), when its user is disabled, or when its row is deleted. Deleting rows is how revocation works: signing out, signing out another session, changing a password (all other sessions end) and, from Task 7, losing a membership. Each sign-in replaces the browser's previous session (no session fixation). A person keeps at most 20 sessions.
- **The cookie is HttpOnly, SameSite=Strict and Path=/.** It is Secure on HTTPS requests, or always with `RUNVEY_SECURE_COOKIES=true`. Behind a reverse proxy, `RUNVEY_TRUST_PROXY` lets Runvey see HTTPS and the client's address.
- **Cross-site requests are refused** on every state-changing API call (403 `ORIGIN_MISMATCH`), using `Sec-Fetch-Site` and then `Origin`, the same approach as Go's `CrossOriginProtection`. `RUNVEY_PUBLIC_URL` is always trusted. This needs no CSRF tokens in the web app.
- **Guessing is slowed twice.** 5 failed sign-ins within 15 minutes lock that username from that address for 15 minutes. The sign-in, setup and invitation routes also allow 30 requests per address per 15 minutes. An unknown username takes as long to refuse as a wrong password, and both get the same message.
- **Invitations are single-use links.** The database stores only the token's hash, and accepting one creates the account and marks the link used in one transaction.
- **Security events go to an `AuditSink`** (sign-in, failed sign-in, sign-out, setup, password change, session revoked, invitation accepted). The open-source build writes them to the server log; a stored, searchable audit log is a separate module (ADR-0004).

## Alternatives considered
- **Stateless JWTs in the cookie:** they can't be revoked before they expire without a server-side list, which is a session table again.
- **Delegating to an identity provider only:** most self-hosted teams don't have one ready. OIDC arrives in M5, beside local accounts.
- **Argon2id:** a slightly stronger hash, but it needs a native module in the image. scrypt is in Node's standard library.
- **A default admin password:** many breaches start there.

## Consequences
- The setup code is in the log, so anyone who can read the logs before setup can create the owner. That is the same trust the log already gets for errors.
- The sign-in lock lives in each server process's memory. A restart clears it, which only shortens a lock, and several replicas each keep their own. A shared store can come with multi-instance support.
- Password reset by email waits for the mailer (M4). Until then an admin resets a password.
