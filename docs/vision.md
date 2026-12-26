# Product Vision

**Vision:** Keep an operator's hostname aligned with a changing WAN address without giving each router a Cloudflare account credential or making the operator write custom DNS integration code.

## Users and needs

| Need | Stakeholder | Desired outcome |
|---|---|---|
| N-01 | Router or appliance operator | Use a standard HTTPS update client on representative legacy and modern devices without exposing the Cloudflare DNS token. |
| N-02 | Dual-stack service owner | Update IPv4 and IPv6 independently or together, without losing the other family during address churn. Remove stale records only on purpose. |
| N-03 | DNS administrator | Enroll and authorize separate clients and keep each client within assigned hostnames and configured zones. |
| N-04 | Service operator | Tell a rejected request from an unchanged or confirmed update, and recover from an uncertain result without guessing what changed. |
| N-05 | Release maintainer | Prove real DNS and enrollment behavior in isolation before promoting changes to production. |
| N-06 | Integrator | Embed the handler in another Worker without silently changing the router contract or losing existing clients during a storage transition. |

## Scope and non-goals

**In scope:** one hostname per update request; at most one managed unambiguous record per address family; scoped client authentication; invitation-based enrollment followed by explicit hostname grants; Cloudflare-hosted DNS; and repository tooling for staging and promotion.

**Out of scope:** general DNS administration, CNAME/MX/TXT editing, managing load-balanced record sets, discovering a router's WAN topology or making a private/CGNAT address reachable, promising support for every firmware, and guaranteeing resolver convergence at the instant an update succeeds.

## Operating scenarios

- **New router:** An administrator issues an invite. The operator redeems it over HTTPS, saves the client credential, and receives an exact hostname grant. The first accepted update creates the missing address record if creation is enabled.
- **IPv6 changes independently:** The router reports only IPv6. The service leaves IPv4 untouched. If IPv6 is retired, the operator uses an explicit IPv6 clear if policy allows it.
- **Uncertain update:** A write response is lost. The operator checks the Cloudflare record state before a destructive retry, or resends the same intended state after backoff.
- **Release:** A maintainer runs the repository gates and verifies enrollment plus the DNS lifecycle in staging. The production job must not run before staging passes.

## Success and follow-on decisions

Use the [SRS](requirements/srs.md) and [traceability matrix](verification/traceability-matrix.md) as acceptance references. First establish a firmware/client compatibility matrix, a measured baseline for update latency and success rate, and a practised restore and rollback path for KV and D1. Until those are measured and agreed, do not promise numerical service-level objectives, recovery times, or an appliance support list. Suggested owners: client compatibility and service measurements—operations; data recovery—deployment maintainer; acceptance evidence—reviewer.
