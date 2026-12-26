# Installation and Deployment

These steps apply to the post-fix source revision. For an existing instance, read [Upgrade and rollback](#upgrade-and-rollback) first. The [root README](../../README.md#deploying-with-github-actions) contains the target JSON template and secret names.

## Prepare targets

1. Inventory each environment's Worker name, account, KV namespace ID, D1 database name/ID, and Cloudflare zone mapping. Staging and production cannot reuse Worker names, KV IDs, D1 IDs, or overlapping DNS zones. Use isolated zones that you administer. Separate the scoped deployment credential from the runtime DNS credential.
2. Configure GitHub environments `staging` and `production` with their respective secrets and set `DDNS_STAGING_TARGET` / `DDNS_PRODUCTION_TARGET` as repository variables. Scope deployment and DNS rights to the intended resources. Protect the production environment with branch restrictions and required reviewers as appropriate; the workflow does not configure those settings.
3. Review [the settings template](../../default-config.json), especially `allow_creation`, `allow_ipv6_auto_clear`, TTL, proxy mode and the block list. Deployment seeds `zone:map` and `config:settings` from generated configuration; it can replace settings previously changed by hand. Reconcile any intentional site-specific differences before promotion.
4. Confirm the actual source checkout has a committed npm lockfile. Review a locally generated staging configuration with `node scripts/prepare-deploy.mjs staging`. This writes local generated configuration only. Confirm `account_id`, `.vars.DDNS_ENVIRONMENT`, exact bindings, routes and zone map before remote operations. Do not check in generated deployment files or secrets.

## Deploy and verify

- Use the [staging-first workflow](../../.github/workflows/ci.yml). Eligible `main` pushes and manual runs build/test, migrate and seed staging, deploy it, and run the staging smoke. Production applies its own migration, seed and deployment only after staging succeeds and environment rules are satisfied. Do not send smoke-test mutations to production.
- Check staging Worker routes and certificates. Confirm the smoke creates, updates, retains the opposite family, and removes only its fixture records. If cleanup fails, identify the fixture in the selected staging zone and data bindings before rerunning.
- For admin work, set `DDNS_ENV` and `DDNS_WRANGLER_CONFIG` to the intended environment and generated config; ensure the authenticated Wrangler account matches. Use the [README admin commands](../../README.md#administration). `seed-config` performs real writes; do not use it as a read-only check. Avoid concurrent edits to the same user's KV grants.
- For a wrapper deployment, bind `KV`, `ONBOARD_DB` and the runtime `CF_API_TOKEN` secret, apply the migration, ensure the real onboarding hostname is routed, and validate Cloudflare's connecting-IP signal before enabling passive updates. The old `X-Onboard-Host` override is no longer recognized.

## Upgrade and rollback

| Phase | Owner action | Evidence to retain |
|---|---|---|
| Before cutover | Record the deployed revision, selected bindings, effective KV settings and zone/grant mapping. Back up KV and D1 as applicable; identify pending old KV invites. | Target IDs, backup references and a redacted state inventory. |
| Cutover | Apply [`0001_onboarding.sql`](../../migrations/0001_onboarding.sql) to the selected D1 database before switching traffic. Preserve existing KV users and grants. Reissue pending KV invites in D1; do not create replacement invites for already enrolled legacy usernames. | Migration result, successful staging smoke and a known legacy credential check. |
| After cutover | Verify one legacy client and one new D1 client, their hostname grants and the expected DNS state. Verify any client that previously depended on implicit pruning has switched to explicit clear. | Evidence linked to the deployed revision, with credentials removed. |
| Recovery | Determine whether settings, schema, or code changed before the failure. Restore intended configuration separately if necessary. Prefer compatible forward recovery after D1 enrollment begins; a return to KV-only code cannot authenticate D1-only users. Do not delete D1 data to force rollback. | Restored config/binding selection; successful checks with both account types, or explicitly recorded limitations. |

The deployment sequence is not atomic across settings, schema, and Worker code. A failed job may still have changed some target state. For local development, the checked-in Wrangler config has placeholder IDs and is not a deploy target. Initialize local D1 as described in [Local development](../../README.md#local-development).
