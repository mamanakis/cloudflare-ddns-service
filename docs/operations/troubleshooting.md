# Troubleshooting

Start by recording the environment, time, endpoint hostname, HTTP status/body, and the intended address family. Protect client credentials, PINs, retry keys, API tokens, and full URLs containing authentication. Check the deployed revision before applying this guide to an older service.

| Symptom | Likely causes | Safe next action |
|---|---|---|
| `401 badauth` | No usable credentials or incorrect client authentication mode | Check the endpoint and HTTPS Basic setup. Do not paste secrets into diagnostic requests or reports. |
| `403 badauth` | Invalid account credentials or active IP block | Stop rapid retries, verify the selected account and credential, and ask the administrator to inspect the expected environment and block policy. A shared WAN IP may affect more than one device. |
| `403 nohost` | Missing grant, protected hostname, missing zone, wrong environment, or a grant not yet visible | Check the authenticated account's `show-user`, hostname policy, and zone map on the explicit target. Allow for KV propagation before changing another grant. |
| `400 dnserr` | Incorrect address family, excluded address, repeated field, mixed update modes, or no usable passive IP | Compare with the [update contract](../requirements/behavioral-spec.md#dns-update-api). Ensure the chosen WAN address is suitable; do not assume the service resolves NAT/CGNAT. |
| `400 notfqdn` | Missing or empty hostname | Supply the exact granted name. This response is not a complete hostname syntax check. |
| `502 911` | Binding/API failure, duplicate touched records, policy failure, or unconfirmed batch | Review the target records, token scope, policy and binding health. Confirm authoritative state using Cloudflare's control plane; do not assume nothing changed. For a transient error, back off or retry the identical desired state. |
| `good` but the old address still resolves | Cached answers, wrong zone, proxy mode, or a separate writer | Check record content and proxy status in the configured Cloudflare zone before checking resolver results. Do not repeat destructive clears because a cache is stale. |
| Onboarding `404` | No active invite, wrong hostname, or failed invite lookup | Verify the real onboarding route and inspect active invites plus D1 health on the selected target. `404` is not proof the DB is healthy. |
| Onboarding `403` or `503` | Expired or already used invite, block, failed recovery, or temporary processing issue | For an interrupted response keep the same tab/request fields and use the eligible retry. Otherwise contact the administrator to verify state; do not send the PIN or retry key in a support request. |
| Staging fails before promotion | Target mismatch, migration/seed failure, certificate delay, smoke check or cleanup failure | Check the actual staging config and workflow step; verify fixture cleanup before rerunning. Keep production isolated. |

For escalation include the commit or deployment version, affected target (without secrets), sanitized results, whether provider state matches intent, and an Actions run link if applicable. Avoid destructive operations until the affected environment and record ownership are confirmed.
