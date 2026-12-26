# Test Strategy

Verify the [SRS](../requirements/srs.md) at several layers. A checked-in test describes coverage; only a result tied to the evaluated revision is execution evidence. The [traceability matrix](traceability-matrix.md) maps requirements to specific code and checks.

## Verification levels

| Level | Method | What it establishes | What it does not establish |
|---|---|---|---|
| Source/build | `npm run typecheck`, `npm run build`, shell syntax checks, diff/link review | Types, emitted distribution, syntax, documentation consistency | Runtime acceptance or permission correctness |
| Local Worker runtime | `npm test`; [Vitest config](../../vitest.config.ts) and [test suite](../../test/ddns.spec.ts) | Worker routing and responses; test bindings; actual D1 schema with local data; mock DNS lookup and batch assertions | Cloudflare REST behavior, global KV timing, browser UX, or real router compatibility |
| Target review | Inspect [`prepare-deploy.mjs`](../../scripts/prepare-deploy.mjs), [`ddns-admin.sh`](../../scripts/ddns-admin.sh), and the [CI workflow](../../.github/workflows/ci.yml); exercise valid and overlapping target fixtures locally | Configuration selection and refusal paths without touching remote state | Correct ownership and permissions of live resources |
| Live staging | Run [`smoke-staging.sh`](../../scripts/smoke-staging.sh) through CI after staging deployment | HTTPS onboarding, denial of independent re-redemption, grant path, dual-stack create, single-family change with preserve, no-op replay, clear, and fixture cleanup | Full concurrency coverage across regions, recovery after migration, every configured zone, or end-user resolver timing |
| Operational acceptance | Representative client updates, backups/restore and rollback rehearsal, check sample resolver behavior | Platform and client suitability for the chosen environment | Universal firmware support or guarantees beyond observed conditions |

## Local checks

Run from the checkout root using Node.js 24 and a committed lockfile:

```bash
npm ci
npm run typecheck
npm test
npm run build
bash -n scripts/ddns-admin.sh
bash -n scripts/deploy-environment.sh
bash -n scripts/smoke-staging.sh
```

- Keep Worker tests independent. Use fixture hostnames and addresses, mock provider calls, and run deferred work to completion where it is part of the assertion. Never use a live token or production zone in a local test.
- For provider changes, assert the HTTP/body result, mutation count, exact target and batch contents. Add a negative case when a validation path must be write-free.
- For state changes, exercise expiry, concurrency, and idempotent retry separately. Use the real migration as the schema input. When changing operator scripts, include invalid, missing and mismatching target inputs.

## Evidence and gaps

Capture the commit SHA, test command or workflow run, environment name, outcome, and any unresolved failures. For staging include provider record-state verification and cleanup outcome, without credentials, invite data or raw request URLs with authentication. Staging performs real writes only against designated fixtures. If staging fails, inspect whether any fixture requires removal before rerunning. Do not treat offline mocks as a substitute for staging.

Priority gaps are in the [traceability matrix](traceability-matrix.md): browser retry flow, expired and lost-response cases, additional grant/routing permutations, live isolation and migration acceptance, and a representative device matrix. No coverage floor, latency objective, or availability claim is set by this document.
