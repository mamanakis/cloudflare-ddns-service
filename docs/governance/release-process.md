# Release Process

Worker deployment and npm publication are separate workflows. A passing unit test, successful staging deployment, or npm publication alone does not demonstrate production acceptance. See the [test strategy](../verification/test-strategy.md) for evidence limits.

## Worker promotion

1. **Maintainer:** Verify the lockfile and local gates. Review any configuration changes, migrations, old-client compatibility and the [traceability gaps](../verification/traceability-matrix.md). Record the exact commit under review.
2. **Deployment operator:** Verify staging/production resource separation, provision required bindings, and check that production has the intended review and branch controls. Use the [deployment runbook](../operations/installation-and-deployment.md).
3. **CI:** The [Worker workflow](../../.github/workflows/ci.yml) performs typecheck, Worker tests, build and shell syntax checks. Only an eligible `main` push or manual run can deploy staging. Production's migration, seed and deploy job is downstream of staging and its smoke assertions. Do not bypass a failed gate by deploying manually.
4. **Reviewer:** Inspect live staging record confirmation, fixture cleanup and any migration evidence. For an upgrade, rehearse recovery with both legacy and D1 identities before promoting. Verify the release environment is actually configured as reviewed; source alone cannot prove approval settings.
5. **Operator after deployment:** Check the deployed revision and intended bindings, then verify a representative assigned client and provider record state. If there is an incident, distinguish configuration, schema and code changes before invoking [rollback guidance](../operations/installation-and-deployment.md#upgrade-and-rollback).

## npm package publication

- Review [`package.json`](../../package.json), including exports and the file allowlist. Use `npm pack --dry-run` on a built checkout as a maintainer check. The package includes built output, the admin script, settings template and migrations; full engineering documentation stays in the tagged repository checkout. Test a clean consumer or wrapper when changing exported functions or binding requirements.
- Use a matching `vX.Y.Z` tag for the version in `package.json`. The separate [npm workflow](../../.github/workflows/publish-npm.yml) validates the tag, installs from the lockfile, runs typecheck/tests/build, makes the admin script executable, and invokes npm publish with provenance. `npm publish` also triggers the `prepublishOnly` gates.
- The npm workflow does not depend on a successful live staging run. Treat review of relevant staging evidence as a maintainer pre-tag action if the change affects production behavior. Publishing a package does not roll out a Worker or run migrations in a consumer's account.

## Release record

Record commit/tag, typecheck/test/build results, staging workflow and relevant requirements, environment assumptions, migration and recovery evidence, operator compatibility notes, artifact reference if published, and unresolved gaps or their human disposition. Use redacted results. Do not record a requirement as passed on the basis of source inspection or a mock when it requires live acceptance.
