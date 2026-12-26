# Detailed Design and Testability

This document maps the [behavioral specification](../requirements/behavioral-spec.md) to the implementation. The [system architecture](system-architecture.md) defines ownership and consistency boundaries; the [SRS](../requirements/srs.md) defines required outcomes.

## Module allocation

| Path | Implementation responsibilities | Test seam |
|---|---|---|
| [`src/index.ts`](../../src/index.ts) | `ddnsHandler`, routing by the actual URL, connection-IP read, auth/zone gates, and `parseDnsIntents` | Synthetic Workers `Request`, bindings and execution context |
| [`src/security.ts`](../../src/security.ts) | `extractCredentials`, `authenticateUserByKey`, password validation, block state and optional alert | KV and D1 fixture accounts; run deferred work with the test execution context |
| [`src/cf-dns.ts`](../../src/cf-dns.ts) | `isHostAllowed`, address validation/canonicalization, `reconcileDnsIntents`, and compatibility wrapper | Mock provider `fetch`, page responses, status envelopes and batch body |
| [`src/onboard.ts`](../../src/onboard.ts) and [`src/onboard-html.ts`](../../src/onboard-html.ts) | Invite lifecycle, guarded state transitions and retry verification; form submission, short-lived in-tab retry state and credential display | Apply the actual migration to test D1; test handler with parallel requests; use a browser to check the form |
| [`src/types.ts`](../../src/types.ts) and [`migrations/0001_onboarding.sql`](../../migrations/0001_onboarding.sql) | Binding and service types; D1 row schema | Typecheck and schema-backed tests |
| [`scripts/ddns-admin.sh`](../../scripts/ddns-admin.sh), [`scripts/prepare-deploy.mjs`](../../scripts/prepare-deploy.mjs), [`scripts/deploy-environment.sh`](../../scripts/deploy-environment.sh) | Validate explicit targets, generate configuration, apply migrations, seed KV, and deploy | Local target fixtures (no remote commands), staging Wrangler and provider API checks |

## DNS request flow

1. Route the request by host and path. For DDNS, evaluate the connecting IP block, extract and verify credentials, and read effective configuration. Check that the normalized name is allowed and resolves to a zone (longest full-label match first; configured fallback otherwise).
2. Parse input into independent `A` and `AAAA` actions: `preserve`, `set`, or `clear`. Invalid explicit/legacy combinations fail before provider access. Configuration can turn an IPv6 `clear` into `preserve`.
3. If a family remains touched, look up DNS records by exact name with pagination. Reject ambiguity for a touched family and reject a planned creation that would conflict with applicable policy or existing records. When creation is planned and the zone count guard is enabled, calculate `current count - planned deletes + planned creates`. Refuse creation if the count is unavailable or beyond the limit.
4. Compare desired values. Canonicalize IPv6 for equivalence; compare content, TTL, and proxy flag. For a proxied record use automatic TTL. Build `posts`, `patches`, and `deletes` as needed. An empty plan does not write.
5. Submit one batch for all changed families. Require an acceptable HTTP status, the provider success flag, and the expected result counts. Exceptions map to `502 911`. Do not pretend that a lost reply proves zero writes.

`reconcileDnsIntents` is the provider-side interface and expects an authorized `zoneId` and hostname from its caller. The retained `reconcileDualStackRecords` call shape now treats `null` as preserve; callers who intend to clear must use typed `clear`. No provider-side helper should be used as an authorization gate by itself.

## Enrollment state

| State | How it is represented | Permitted transition |
|---|---|---|
| Open invite | Username row with current invite ID, PIN and an unelapsed expiration | Admin may replace an unredeemed invite; a qualifying wrong PIN increments the counter; a valid submission may redeem. |
| Expired or closed | Expiration elapsed or PIN cleared by the attempt limit | Cannot redeem; administrator can reissue for an unregistered username. |
| Enrolled | PIN and expiry cleared; salted credential hash and retry verifier committed | Authentication becomes possible; a matching eligible retry returns the same secret, not a new enrollment. |
| Authorized | Enrollment or legacy credential plus explicit KV hostname grant | DDNS allowed within both the grant and configured DNS policy. The grant is not part of the D1 transaction. |

The guarded D1 write checks the current invite ID and active state before mutation, so reissuing an invite does not let a stale request consume its replacement. Redemption commits credential and recovery state together. The browser holds a retry key in memory and resubmits it for the same fields; reload loses that retry state. The service stores a retry verifier rather than the retry key, and a credential hash rather than the token/password. Invite PINs are stored in the D1 row. Redemption or reaching the attempt limit clears the PIN; expiration alone prevents use but does not purge it. Do not log PINs, passwords, tokens, or retry keys.

## Runtime data ownership

| Interface | Writer | Read/use |
|---|---|---|
| `KV` keys `zone:map`, `config:settings` | Admin/deploy config seed | Worker routing, policy, and desired DNS defaults |
| `KV` key family `user:<username>` | Admin/operator provisioning | Legacy credential hash and salt where present; hostname grants for legacy and D1 users |
| `KV` key families `ratelimit:`, `blocked_ip:`, `audit:` | Worker | Failed DDNS auth counters/blocks and best-effort onboarding audit; onboarding reads block status. Audit expiry is 90 days in source, not a retention guarantee. |
| `ONBOARD_DB` table `onboarding` | Admin invite issuance and Worker redemption/attempts | Portal availability, authoritative enrollment/recovery, and authentication for D1 users |
| `CF_API_TOKEN` | Deployment secret | Worker uses for Cloudflare DNS read/mutation; not a client credential |

## Failure handling and testability

- Mock a provider rejection and a missing confirmation separately; neither is success. Check the number of batch writes, not just response text. Test both touched and preserved families.
- Use schema-backed parallel enrollment checks for a single winner, bounded attempts, and repeatable recovery. Browser integration and expired recovery are distinct from the happy-path handler tests.
- Source uses a KV read/modify/write for DDNS IP throttling and `waitUntil` for asynchronous work. Do not extrapolate a sequential test to cross-edge enforcement. Onboarding audit and webhook payloads contain operational identifiers; restrict access and verify redaction before sharing evidence.
