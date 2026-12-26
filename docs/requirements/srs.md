# Software Requirements Specification

This specification records the intended contract of the post-fix source. A **shall** expresses a testable requirement, not proof of compliance. See the [vision](../vision.md) for stakeholder needs and the [traceability matrix](../verification/traceability-matrix.md) for evidence and gaps.

## Scope and assumptions

- A Cloudflare deployment terminates HTTPS and provides the connecting IP when passive detection is used. Callers should use `GET /nic/update`; the [behavioral specification](behavioral-spec.md) distinguishes supported use from retained compatibility behavior.
- Administrators control the zone map, client grants, and Cloudflare bindings. A router does not receive the Cloudflare DNS API token.
- The service manages IPv4 `A` and IPv6 `AAAA` at a single hostname per request. It does not guarantee globally routable client connectivity, cross-writer locking, or atomic propagation to resolvers.

## Functional requirements

| ID | Need | The service shall… | Acceptance criterion |
|---|---|---|---|
| FR-01 | N-01, N-03 | Authenticate DDNS requests using per-client credentials and apply hostname grants independently of authentication. | A granted client can update its assigned name; missing/rejected credentials or a missing grant cannot cause DNS writes. |
| FR-02 | N-03 | Match exact grants and strict subdomains of suffix grants, and enforce protected-label rules before granting access. | A granted unblocked child succeeds; a suffix apex not separately granted, unrelated name, and blocked name do not. |
| FR-03 | N-03, N-06 | Resolve a hostname to the most specific matching zone; use a configured fallback only if no mapped zone matches, without bypassing hostname authorization. | A child zone wins independently of map order; no match and no fallback returns `nohost`. |
| FR-04 | N-02 | Distinguish set, preserve, and explicit clear for each address family. | An omitted family is preserved in explicit, legacy, and passive updates. An empty explicit field clears only its own family, subject to policy. |
| FR-05 | N-02, N-04 | Reject invalid, ambiguous, or mixed-style address input before DNS API activity. | Bad input returns `400 dnserr`; even a valid address or clear bundled with invalid input has no effect. |
| FR-06 | N-02, N-04 | Reconcile the requested content, time to live (TTL), and proxy mode; reject ambiguous record sets and disallowed creations before a write. | Equivalent IPv6 forms produce no write if other desired fields match; TTL drift can be corrected; ambiguity or policy failure prevents mutations. |
| FR-07 | N-02, N-04 | Submit a changed request as one DNS batch and report success only after the provider acknowledges the operation. | A mixed update/clear sends one batch; a rejected or unconfirmed provider reply does not return `good`. |
| FR-08 | N-03 | Enroll at most one credential per valid invite, enforce the expiration and three-failure limit, and allow recovery of the same credential within the retry contract. | Concurrent different submissions for one invite produce one enrolled credential; three counted wrong PINs close the invite; a matching eligible retry returns the same credential. |
| FR-09 | N-03 | Keep new accounts without hostname grants until explicitly authorized; preserve existing KV credentials during the D1 transition. | A new credential initially returns `nohost`; adding a grant permits the intended update; an existing KV client still authenticates. |
| FR-10 | N-03, N-05 | Require an explicit environment and resource binding for remote administrative operations. | A valid target selects its own account, KV, and D1; ambiguous bindings and environment mismatches fail before remote mutation. |

## Quality and operational requirements

| ID | Need | Requirement | Acceptance criterion |
|---|---|---|---|
| QR-01 | N-01, N-03 | Keep provider tokens out of clients and stored client credentials out of plaintext credential records. Use HTTPS and prefer header authentication in operator guidance. | Inspect the Worker bindings, credential storage and a redacted representative client configuration. |
| QR-02 | N-04 | Keep response categories distinguishable and make repeated unchanged desired-state requests a no-op when there are no intervening changes. | `good`, `nochg`, and errors remain distinct; repeated unchanged input yields `nochg` without a DNS write. An ambiguous completion is not advertised as success. |
| QR-03 | N-03, N-04 | Apply separate controls to invite attempts and failed DDNS authentication, and keep onboarding audit writes off the request critical path. | Verify D1 attempt handling, sequential DDNS IP throttling under isolated conditions, and best-effort onboarding audit. Do not infer a globally precise KV block threshold. |
| QR-04 | N-05 | Build and test from a committed lockfile and require an isolated staging smoke result before the production job is eligible. | Pull requests do not deploy. A failed staging run prevents promotion; resource isolation and live DNS behavior are verified in the designated environment. |
| QR-05 | N-05, N-06 | Document wrapper compatibility, the KV-to-D1 transition, and data recovery restrictions. | A maintainer can identify the bindings, reissue outstanding KV invites, and demonstrate a recovery path without losing post-cutover D1 users. |

## Release acceptance exclusions

Testable requirements are not measured service levels. Availability, latency, recovery objectives, retention beyond the code's configured behavior, and supported firmware remain deployment-specific decisions. They must not be inferred from unit tests or a successful smoke run.
