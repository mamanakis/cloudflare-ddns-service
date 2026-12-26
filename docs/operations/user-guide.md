# User Guide

Use this service to keep an assigned hostname pointed at a changing WAN address. It updates DNS records, not your router, firewall, port forwarding, or internet connectivity.

## Register and authorize a client

1. Ask the administrator for the real onboarding URL and an invite, typically at `onboard-ddns.<domain>`. Submit the invited username and PIN over HTTPS.
2. Save the returned credential in the router or a secret manager. Do not send it in issue reports or put it in a URL. If the response is interrupted, keep the browser tab open and retry with unchanged fields. See the [retry contract](../requirements/behavioral-spec.md#onboarding-api).
3. Ask the administrator to grant the exact hostname. Successful enrollment alone allows no DNS updates. New or changed grants in KV may take time to reach all edges.

## Choose an update mode

| Client capability | Recommended update | Effect |
|---|---|---|
| Explicit IPv4 and IPv6 fields | Send `ip` and `ipv6` values | Set both families in one request. |
| A single DynDNS2 address field | Send `myip` with the reported address | Preserve the unreported family. |
| No usable address field | Omit address fields | Update the family of the Cloudflare-observed connection, not both. Verify that this is the intended address. |
| Retiring one family | Use an explicit empty `ip=` or `ipv6=` in a controlled request | Clear only the selected family, subject to IPv6 policy. An omission is not a clear. |

Use the [README examples](../../README.md#client-update-contract) as starting points. Use HTTPS, the DDNS endpoint (normally `ddns.<domain>/nic/update`) and separate username/password fields where the client supports them. Use real, reachable WAN addresses; the examples use reserved documentation values.

## Operate and verify

- Check the initial response. `good` is confirmation from the provider; `nochg` means no write was needed; neither proves all resolvers see the change yet.
- Verify the effect in the configured Cloudflare zone, then check resolver visibility separately as needed. Proxied records may present proxy addresses rather than the configured origin.
- Do not repeatedly retry permanent input or credential failures. For a transient `911`, back off and retry the same desired state, or verify Cloudflare's record state before changing intent.
- Before assigning a suffix grant, confirm which child names it will authorize. Prefer exact grants when a client needs only one hostname. Remove a retired client's grants using the administrator CLI, and separately review any associated DNS records; revocation does not delete them.

See [Troubleshooting](troubleshooting.md) for the response map and [Deployment](installation-and-deployment.md) for administrator setup.
