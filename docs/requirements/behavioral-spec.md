# Behavioral Specification

This is the external contract for the post-fix source. For caller examples see the [User Guide](../operations/user-guide.md); for implementation see [Detailed Design](../architecture/detailed-design.md).

## DNS Update API

The supported client interface is HTTPS `GET /nic/update` with HTTP Basic authentication and one `hostname`. The implementation also recognizes `/` on a non-onboarding host and compatibility credential forms in [`extractCredentials`](../../src/security.ts). Compatibility behavior is not a promise that other HTTP methods are rejected. Do not recommend credentials in URLs; prefer an authorization header. Normalize the requested hostname by trimming whitespace, lowercasing, and removing a trailing dot. Check the account's exact and suffix grants and the protected-label rules before DNS access. A suffix grant covers proper subdomains, not the suffix apex itself. A configured zone or fallback is still required.

| Input form | IPv4 intent | IPv6 intent | Notes |
|---|---|---|---|
| `ip=<v4>&ipv6=<v6>` | Set | Set | A nonempty value is trimmed and validated for its expected family. |
| `ip=<v4>` | Set | Preserve | Omission never means clear. The IPv6-only form is symmetric. |
| `ipv6=` | Preserve | Clear | If `allow_ipv6_auto_clear=false`, treat as preserve. `ip=` clears IPv4. Both can be explicitly cleared in one request. |
| `myip=<v4>` or `myip=<v6>` | Set only if IPv4 supplied | Set only if IPv6 supplied | Preserve the other family. A comma-separated pair can set both, in either input order. |
| No address fields, or blank `myip` only | Set if an accepted connecting IPv4 | Set if an accepted connecting IPv6 | Use the Cloudflare-provided connecting IP; preserve the opposite family. |
| Bad address, two addresses of one family, repeated field, or mixed explicit/`myip` syntax | Reject | Reject | Whitespace-only nonempty explicit values are invalid rather than clears. No DNS lookup or mutation. |

Validation checks syntax and a defined set of excluded address ranges; it is not a test of global reachability. The documentation IP ranges used in fixtures are not actual WAN addresses. For each touched family, `set` converges content, TTL, and proxy mode; `clear` removes one existing record or leaves an absent record unchanged. More than one match in a touched family is an error. Preserved families are not modified. Changes are submitted in one DNS batch; response confirmation describes the provider transaction, not resolver visibility.

### DNS responses

| HTTP | Plain-text body | Meaning |
|---:|---|---|
| 200 | `good [addresses]` | A batch was accepted and confirmed. |
| 200 | `nochg [addresses]` | No DNS mutation was needed. |
| 401 | `badauth` | No usable credentials; includes a Basic challenge. |
| 403 | `badauth` or `nohost` | Authentication or IP block failure, or no matching allowed hostname and zone. |
| 400 | `notfqdn` or `dnserr` | Missing/empty `hostname`, or invalid address input. `notfqdn` is not a complete hostname syntax validator. |
| 502 | `911` | Storage, reconciliation, policy, or provider failure. The write outcome can be unknown; see [troubleshooting](../operations/troubleshooting.md). |
| 404 | `notfound` | Unrecognized DDNS path. |

Successful response addresses are the canonical values requested by `set`, in IPv4 then IPv6 order, not an inventory of records. A clear-only operation may return bare `good` or `nochg`.

## Onboarding API

On the onboarding host, `GET /` serves the enrollment form when at least one unexpired invite exists, and otherwise returns `404`. The current implementation also returns `404` on that route if the invite lookup fails. `POST /onboard` (and the retained `POST /` alias) accepts JSON with `username` and an eight-digit PIN. `mode` defaults to `token`; `password` mode requires a user-supplied password accepted by the service policy. A successful response is JSON with `username`, `secret`, and `mode`. Treat the response as credential material. A new enrollment applies no hostname grants.

- A counted wrong PIN increments that invite's attempt counter; the third closes it. Malformed submissions and expired invites are not counted as wrong PINs on an active invite.
- An optional client-generated `retryKey` is 64 lowercase hex characters from cryptographic randomness. Within ten minutes from successful enrollment, an eligible retry reuses the original username, PIN, mode, retry key, and password if applicable. It returns the same credential. A new submission with a different retry key cannot replay the invite. Without an explicit key, a lost successful reply cannot be recovered by the caller.
- Invalid payload or password policy returns `400`; a rejected or expired invite, IP block, or rejected recovery returns `403`; a processing failure returns `503`. A `503` does not establish that the enrollment was not committed; retry the original submission according to the contract.

## Conformance vectors

These are illustrative staging or fixture vectors, with an authorized client and no concurrent writer unless stated. See the [traceability matrix](../verification/traceability-matrix.md) for implemented checks.

| Vector | Given and when | Expected |
|---|---|---|
| V-01 | Both records exist; report `myip=192.0.2.11` with a changed IPv4 value. | `good 192.0.2.11`; update `A`, leave `AAAA` untouched. |
| V-02 | Both records exist; send `ipv6=` with clearing enabled. | `good`; remove `AAAA` only. Repeating returns `nochg`. |
| V-03 | Both records exist; send `ip=192.168.1.10&ipv6=`. | `400 dnserr`; no DNS lookup or write. |
| V-04 | `AAAA` is `2001:db8::1` and settings match; report `ipv6=2001:0db8:0:0:0:0:0:1`. | `nochg 2001:db8::1`; no mutation. |
| V-05 | A request touches a family with duplicates, or cannot create a required record under policy. | `502 911`; no batch sent and other requested changes are not applied. |
| V-06 | Two legitimate concurrent submissions with different retry keys use one valid invite. | One enrollment; the other submission is rejected. The winning request can recover the same credential with its original key. |
