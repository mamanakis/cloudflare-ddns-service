# cloudflare-ddns-service

A multi-tenant Cloudflare Worker for DynDNS2-style updates to `A` and `AAAA` records. Give each router a service credential and an exact hostname or approved suffix; keep the Cloudflare DNS API token on the Worker. The onboarding portal uses single-use PIN invitations. The Worker stays dependency-free at runtime and uses Cloudflare KV and D1 bindings.

## Project documentation

Start with the [documentation index](docs/README.md) for the product vision, requirements, architecture, design decisions, verification, and operator runbooks. These source documents track the checkout; for an installed npm release, use the matching repository tag.

## Client update contract

Send `GET /nic/update` over HTTPS with HTTP Basic authentication. The examples use `curl --user` so credentials are not embedded in URLs. On appliances, use separate username and password fields where available. Test the actual firmware or software client before using it in production; a client that supports only single-stack updates will preserve the other address family.

```bash
# Set both families. Use your own globally reachable WAN addresses.
curl --user "$DDNS_USER:$DDNS_SECRET" 'https://ddns.example.com/nic/update?hostname=gw.example.com&ip=192.0.2.10&ipv6=2001:db8::10'
# Legacy DynDNS2 form. A single myip value changes only its own family.
curl --user "$DDNS_USER:$DDNS_SECRET" 'https://ddns.example.com/nic/update?hostname=gw.example.com&myip=192.0.2.10,2001:db8::10'
# Explicitly clear AAAA, preserving A. A blank ip= explicitly clears A.
curl --user "$DDNS_USER:$DDNS_SECRET" 'https://ddns.example.com/nic/update?hostname=gw.example.com&ipv6='
# Detect the connecting IP via Cloudflare and update only that family.
curl --user "$DDNS_USER:$DDNS_SECRET" 'https://ddns.example.com/nic/update?hostname=gw.example.com'
```

- An omitted `ip` or `ipv6` preserves that family. A present parameter with an exactly empty value clears that family; `allow_ipv6_auto_clear=false` disables `AAAA` clearing. Both explicit fields may be cleared in the same request. `myip` and passive detection never clear records.
- `myip` accepts one address per family, separated by a comma if both are sent. A missing or empty `myip` with no explicit fields uses passive detection. Do not mix `myip` with `ip`/`ipv6` or repeat an address parameter. An invalid field rejects the entire update with `dnserr` before any DNS changes.
- `good [addresses]` indicates a confirmed change; `nochg [addresses]` indicates no change. The optional address list reports the values requested for update, not the full DNS state. Non-`2xx` replies include the existing DynDNS2-style error text.
- One hostname can have at most one managed record per address family. This service refuses to modify or clear a family when that family has multiple records; fix duplicates outside the updater. For non-empty address fields, address, TTL and proxy status converge together. Cloudflare controls TTL automatically when proxying is enabled.
- Each request's changes go to Cloudflare in one DNS batch transaction. DNS propagation and external writes are not atomic with that transaction. If the result is `911`, DNS state may be unknown (for example, if the API reply was lost); retry the same desired state after backoff or verify the records via the Cloudflare API. Avoid multiple systems independently managing the same records.
- When zones overlap, the longest matching suffix wins. Hostname authorization remains per-user. A wrapper can still supply `CF_ZONE_ID` as a fallback when no zone matches.

## Deploying with GitHub Actions

1. Provision separate **staging** and **production** Workers (distinct names), KV namespaces, D1 databases and non-overlapping Cloudflare DNS zones. Use credentials scoped to each environment's account/resources. The workflow will not discover a namespace by name or pick a default zone.
2. Create GitHub environments named `staging` and `production`. Set `CF_ACCOUNT_ID`, `CF_API_TOKEN_DEPLOY`, and `CF_API_TOKEN` as **environment** secrets. The deployment token needs the account and zone permissions to bind the Worker routes, write its KV configuration and apply D1 migrations. The runtime token needs DNS Write access only for the configured zones. Protect the production environment with required reviewers and restrict it to `main`.
3. In the repository, go to **Settings > Secrets and variables > Actions > Variables** and add two **repository variables**: `DDNS_STAGING_TARGET` and `DDNS_PRODUCTION_TARGET`. Paste one JSON object into each, using the structure below and the actual Cloudflare resource IDs. Keep API tokens in the environment secrets from step 2; do not include them in either JSON object. Keep the deployed Worker name and KV ID for production if upgrading an existing installation.

```json
{
  "account_id": "11111111111111111111111111111111",
  "worker": "cloudflare-ddns-service-staging",
  "kv_id": "22222222222222222222222222222222",
  "d1_name": "ddns-staging-onboarding",
  "d1_id": "33333333-3333-4333-8333-333333333333",
  "zones": { "example.net": "44444444444444444444444444444444" }
}
```

Both target objects must be available to the staging job so it can reject shared resources and overlapping DNS zones before deploying. If **Validate deployment targets** reports a missing variable, check the repository's **Variables** tab rather than **Secrets** or the individual environment settings. To check targets locally without generating files or contacting Cloudflare, set both variables in your shell and run `node scripts/prepare-deploy.mjs staging --check`.

4. Confirm `package-lock.json` (or `npm-shrinkwrap.json`) is tracked before enabling deployment. If it is actually missing, generate one from the repository with `npm install --package-lock-only`, review it, and commit it. CI uses `npm ci` with no unpinned fallback. `NPM_TOKEN` is only needed by the optional npm publication workflow.

Pull requests run tests and build only. A push to `main` (or a workflow dispatch on `main`) deploys and tests staging first. Smoke tests complete PIN registration and confirm live DNS creation, update, opposite-family preservation, unchanged responses and removal using temporary staging records. Production does not write settings, apply migrations, or deploy unless staging succeeds. Both deployments seed settings from `default-config.json`; put intended changes under change control, and review existing KV settings before the first promotion. Re-run staging if the custom-domain certificate has not finished provisioning by the end of the bounded smoke run.

### Upgrading from the KV-only release

- Apply `migrations/0001_onboarding.sql` through Wrangler on the selected D1 binding before switching traffic. The deployment workflow applies migrations automatically.
- Existing `user:<username>` KV credentials and hostname grants still work. New credential hashes live in D1; new hostname grants are still stored in KV. Back up both stores. A rollback to code that only knows KV will not recognize new D1 accounts; plan rollback around that limitation rather than deleting D1 data.
- Outstanding KV `invite:` entries are not migrated. Reissue them through the updated admin CLI and let old keys expire or remove them with the explicitly selected namespace. Do not issue duplicate invites for legacy usernames during cutover.
- For wrapper projects, bind D1 as `ONBOARD_DB` alongside `KV` and set `CF_API_TOKEN` as a Worker secret. The obsolete `X-Onboard-Host` override is no longer honored; use the real onboarding hostname or configure `ONBOARD_HOST` for one exact hostname. The exported `reconcileDualStackRecords` function keeps its call shape but preserves null families. Use `reconcileDnsIntents` for an explicit `clear`.

### Local development

Use Node.js 24, `jq`, and `curl`. Install from the lockfile using `npm ci`; then run `npm run typecheck`, `npm test`, and `npm run build`. The checked-in `wrangler.jsonc` uses local-only placeholder IDs. For `npm run dev`, first initialize the local database with `npx wrangler d1 migrations apply ONBOARD_DB --local`. Never deploy that placeholder configuration.

## Administration

Select the environment and its explicit deployment config before running remote commands. Generate the JSON config using `node scripts/prepare-deploy.mjs staging` (or `production`) with both target variables set, or provide an equivalent JSON config with matching `.vars.DDNS_ENVIRONMENT`, exact account ID, and `KV`/`ONBOARD_DB` bindings. If `CLOUDFLARE_ACCOUNT_ID` is already set, it must match the file. Authenticate Wrangler for that account first.

```bash
export DDNS_ENV=staging
export DDNS_WRANGLER_CONFIG="$PWD/wrangler.deploy.jsonc"
bash scripts/ddns-admin.sh invite home-router 24
# After the user registers at https://onboard-ddns.<domain>/:
bash scripts/ddns-admin.sh allow-exact home-router gw.example.com
bash scripts/ddns-admin.sh allow-suffix home-router .vpn.example.com
bash scripts/ddns-admin.sh show-user home-router
bash scripts/ddns-admin.sh list-users
bash scripts/ddns-admin.sh list-invites
bash scripts/ddns-admin.sh revoke-host home-router gw.example.com
bash scripts/ddns-admin.sh audit 20
```

The invite stops working after redemption or three wrong PIN submissions. The portal's success page displays a token once. If the response is interrupted, retry from the same open browser tab with unchanged fields. API clients may include a cryptographically random 64-character lowercase hex `retryKey`; keep it private and reuse it with the same submission for up to ten minutes to recover the *same* credential. Clients that omit it can still enroll, but cannot recover a lost response. Newly registered accounts have no hostname grants. KV authorization changes can take time to propagate.

## Configuration reference

| Setting | Template default | Behavior |
|---|---:|---|
| `zone_map` | Example domains | Maps root domains to Cloudflare zone IDs. Deployments substitute the selected target's map. |
| `block_list` | `admin`, `root`, `test`, `hack`, `onboard-ddns`, `ddns` | Protected leftmost labels, including the matching hyphenated forms. |
| `allow_creation` | `true` | Controls creating missing records. Existing records may still be updated or explicitly cleared. |
| `default_ttl` | `60` | Desired TTL of non-proxied records when an address is supplied, in seconds (`1` = Auto). Choose a value supported by your Cloudflare plan. |
| `default_proxied` | `false` | Whether records are proxied. Proxied records use automatic TTL. |
| `allow_ipv6_auto_clear` | `true` | Allows an explicit empty `ipv6=` to clear an existing `AAAA`. |
| `max_zone_records` | `150` | Preflight limit on the projected zone record count when creating records (`0` = bypass). This check does not lock out other concurrent writers. |
| `rate_limit_max_fails`, `rate_limit_window_sec` | `3`, `300` | Failed DDNS authentications per IP within the configured counting window; separate from invite attempts. |
| `rate_limit_block_sec`, `penalty_type`, `max_penalty_sec` | `3600`, `logarithmic`, `3600000` | Base IP block duration, fixed or escalating penalty, and maximum duration. |
| `alert_webhook_url` | empty | Optional JSON webhook for DDNS IP lockouts. |

## Importing as an npm package

```typescript
import { ddnsHandler } from "cloudflare-ddns-service";
export default { fetch: ddnsHandler };
```

License: MIT.
