# ADR-0004: Open core: an AGPL Runvey for everyone, paid editions for organisations

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-27 |

## Context

Runvey has two goals: to be a useful testing tool that anyone can run and inspect, and to leave room for a paid offering later, published by Foundry App Studio. Its owner is the only author today.

A fully private product would earn nothing until it had customers, and a new, closed testing tool from a solo maker struggles to win any. People adopt developer tools they can try, self-host and read. A fully open product with no paid edition leaves no way to fund the work.

Anyone can clone public code, and AI tools make rebuilding fast. What protects the project is not secrecy but four things: copyright, a strong copyleft licence, the Runvey name, and keeping paid features out of the public code.

## Decision

**Runvey is open core.**

1. **The core is public, under AGPL-3.0-only.** It holds everything an individual or a team needs to test their software: APIs, tests, runs, browser flows, schedules, CI calls, alerts, workspaces with the built-in roles, and the AI features with the user's own provider key.
2. **Paid editions serve organisations, not individuals.** They are features that the person paying cares about more than the person testing:
   - **Runvey Cloud:** hosted by Foundry App Studio, with no setup, backups included, and optional AI usage without your own key.
   - **Team and enterprise features:** single sign-on beyond the core's generic OIDC (SAML, SCIM provisioning), custom roles, an audit log, long-term run history and retention controls, and usage reporting across workspaces.
   - **Services:** setup, migration, support with response times, and custom work.
3. **Where a feature goes is decided by one test:** if an individual tester or a small team needs it to do their job, it's core. If it mainly exists for administration, compliance or scale across an organisation, it may be paid. When a feature is unclear, it goes to core.
4. **Nothing moves from core to paid.** Once a feature is public, it stays public. A paid feature may move to core.
5. **Paid code never enters this repository.** It lives in a separate private module or repository, owned by the owner and under a commercial licence, and it plugs into published extension points in the core. The core must build, test and run on its own.
6. **Contributions use the DCO, not a CLA.** Outside contributions stay under AGPL. Because paid code is separate, the core never needs relicensing. The owner may still offer the core under a commercial licence to companies that can't accept the AGPL, provided outside contributions are kept out of that offer or each contributor agrees to it.
7. **The name is Runvey's own.** Forks may use the code under the AGPL, but not the Runvey name or logo (see [docs/brand/README.md](../brand/README.md)). The name is used with ™ until it is registered.

This record states the principles and the split. Prices, plans and the business itself are not kept in this repository.

## Alternatives considered

- **Fully private, sold as a closed product.** This keeps the code secret, but the idea is already public and can be rebuilt without it. Adoption would be slow, and the owner's work would stay invisible. Rejected.
- **Open source under a permissive licence (MIT or Apache-2.0).** This gives the widest adoption, but anyone could ship a closed fork or a competing hosted service without giving anything back. Rejected: the AGPL makes a hosted fork publish its changes.
- **Source-available licences (BSL, the Elastic licence).** These block competing services more strongly, but they are not open source. Many companies won't adopt them, and they lose the community and portfolio value. Rejected for now. The owner can still choose one for future versions.
- **A CLA so that every contribution can be relicensed.** This gives the most legal room, but it puts off contributors. A separate paid module gives the same commercial room without it. Rejected.

## Consequences

- The project and its engineering are public from the first push, which serves the owner's portfolio and lets users try it without asking.
- The core needs stable extension points (authentication providers, permission checks, retention, audit events) so that a private module can add paid features. They are designed in as each milestone touches those areas, not bolted on later.
- Every new feature gets a core-or-paid call when it is planned, recorded in its milestone plan using the test in point 3.
- Anyone can run the core free forever. The paid editions have to earn their price through hosting, organisation features and support, not by holding back basic testing.
- The Runvey name is the one asset a fork can't take, so the name gets protected: a clearance search before launch, and registration once Runvey has users or income.
