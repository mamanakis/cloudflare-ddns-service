# Contributor Workflow

## Change the contract and evidence together

1. Open a focused change. Name the affected requirement IDs or say why it is documentation-only. Describe expected behavior, impact on existing clients, and any migration or release dependency.
2. Use the [source map](../README.md#source-and-artifact-map) and the [traceability matrix](../verification/traceability-matrix.md) to identify implementation and test ownership. Keep controller, DNS adapter, enrollment and deployment responsibilities separate.
3. Update the SRS for changed obligations, the behavioral specification for caller-visible changes, and an ADR for a durable storage, interface, or deployment choice. Update verification coverage and operator guidance in the same review.
4. Run the [local checks](../verification/test-strategy.md#local-checks) for executable changes. For documentation-only changes, verify Markdown links, anchors, commands and examples against the source, as well as `git diff --check`. Do not report gates you did not run.
5. In the pull request, record affected requirement IDs, test commands/results, operational caveats, and staged or deferred acceptance checks. Leave deployment and rollback decisions to the maintainer and operator responsible for the environment.

## Repository conventions

- Use TypeScript types for Worker bindings and explicit tagged intent at the DNS boundary. New runtime dependencies require justification; keep provider-specific behavior in the provider adapter.
- Keep unit/Worker tests free of live credentials and remote mutations. Place migration changes in numbered, reviewable files and test old/new coexistence rather than assuming a reverse migration is safe.
- Use HTTPS and example hostnames/addresses in documentation; do not commit actual tokens, PINs, retry keys, environment-specific exports, generated Wrangler deployment configs, or sensitive logs. Preserve the repository's existing file conventions; use UTF-8 Markdown and stable relative links for source docs.
- Treat CLI targeting, schema, public exports and deployment workflow changes as cross-boundary changes. Ask the relevant operator and reviewer to check compatibility and recovery effects, not just syntax.

See [Release Process](release-process.md) for promotion and publish evidence.
