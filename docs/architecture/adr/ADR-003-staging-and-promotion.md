# ADR-003: Isolated Staging Before Production

**Status:** Implemented in source; environment setup and live evidence pending.

**Requirements:** FR-10, QR-04, QR-05.

**Context:** A smoke test cannot protect production if the pipeline changes the live Worker or live settings first. Namespace discovery by name suffix can select a different tenant or environment.

**Decision:** Use explicit targets for Worker, account, KV, D1 and zones; reject mismatches and overlaps. Run real DNS and onboarding checks on isolated staging resources. Make the production job depend on staging success and use separate GitHub environment secrets and controls.

**Alternatives:** Preview the production Worker with production bindings (still shares writable state); rely only on local mocks (misses provider API, TLS, routing and propagation); manually deploy first and verify afterwards (no enforced gate).

**Consequences:** Additional resources, permissions, and setup are needed. Maintainers must configure environment reviewers/branch controls if required. The production deployment sequence itself is not one transaction across schema, settings and code; retain recovery evidence.

**Follow-up:** Prove failed staging prevents production eligibility and capture one clean live run. See [Release Process](../../governance/release-process.md).
