# Cloudflare DDNS Documentation

`cloudflare-ddns-service` is a Cloudflare Worker and npm package for DynDNS2-style updates to DNS `A` and `AAAA` records. The [root README](../README.md) remains the quick start. Use this index to find the engineering specification and operator guidance.

**Baseline:** These documents describe the source after the functional-fixes change (explicit DNS record intent, Cloudflare DNS batches, D1 onboarding, and staging before production). They do not describe the older KV-only release or assert that any release has passed live acceptance. For an installed package or deployed Worker, check the matching source tag or revision first.

## Audience guide

| Audience | Start here | Use it to |
|---|---|---|
| Product owners and maintainers | [Product Vision](vision.md), [Software Requirements](requirements/srs.md) | Assess scope, outcomes, and proposed follow-on work. |
| Router operators and administrators | [User Guide](operations/user-guide.md), [Deployment](operations/installation-and-deployment.md), [Troubleshooting](operations/troubleshooting.md) | Enroll a client, choose its update mode, operate an environment, and recover safely. |
| Developers and integrators | [Behavioral Specification](requirements/behavioral-spec.md), [System Architecture](architecture/system-architecture.md), [Detailed Design](architecture/detailed-design.md), [Decision Records](architecture/adr/README.md) | Understand the external contract, internal boundaries, and reasons for the design. |
| Reviewers and release maintainers | [Test Strategy](verification/test-strategy.md), [Traceability Matrix](verification/traceability-matrix.md), [Contributor Workflow](governance/contributor-workflow.md), [Release Process](governance/release-process.md) | Identify evidence by requirement and distinguish repository checks from live acceptance. |

## Source and artifact map

| Role | Authoritative files |
|---|---|
| Worker routing and contracts | [`src/index.ts`](../src/index.ts), [`src/types.ts`](../src/types.ts) |
| Authorization and DNS reconciliation | [`src/security.ts`](../src/security.ts), [`src/cf-dns.ts`](../src/cf-dns.ts) |
| Onboarding and D1 schema | [`src/onboard.ts`](../src/onboard.ts), [`src/onboard-html.ts`](../src/onboard-html.ts), [`migrations/0001_onboarding.sql`](../migrations/0001_onboarding.sql) |
| Operator tooling and settings | [`scripts/ddns-admin.sh`](../scripts/ddns-admin.sh), [`wrangler.jsonc`](../wrangler.jsonc), [`default-config.json`](../default-config.json) |
| Tests and deployment | [`test/ddns.spec.ts`](../test/ddns.spec.ts), [`vitest.config.ts`](../vitest.config.ts), [deploy workflow](../.github/workflows/ci.yml), [staging smoke](../scripts/smoke-staging.sh) |
| npm artifacts | [`package.json`](../package.json) defines the public exports and package contents. The [publish workflow](../.github/workflows/publish-npm.yml) is separate from Worker deployment. The full `docs/` tree lives in the source repository. |

The SRS states **what must hold**; the behavioral specification defines **what callers observe**; architecture and design explain **how the source implements it**. The traceability matrix identifies evidence and gaps. Keep these in sync in the same change when a contract moves.
