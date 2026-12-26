# Architecture Decision Records

These records describe choices present after the functional-fixes change. “Implemented in source” is not release approval. Proposed changes should identify the affected requirements, alternatives, compatibility effects and verification evidence.

| ID | Decision | Status |
|---|---|---|
| ADR-001 | [Represent explicit DNS intent and batch provider changes](ADR-001-dns-intent-and-batch.md) | Implemented in source; live acceptance pending |
| ADR-002 | [Use D1 for invite redemption while preserving KV identities and grants](ADR-002-transactional-onboarding.md) | Implemented in source; migration acceptance pending |
| ADR-003 | [Isolate staging and gate promotion](ADR-003-staging-and-promotion.md) | Implemented in source; environment setup and live evidence pending |
| ADR-004 | [Separate tenant grants from longest-suffix zone routing](ADR-004-zone-and-tenant-boundaries.md) | Implemented in source; multi-zone deployment evidence pending |

See [System Architecture](../system-architecture.md), [Detailed Design](../detailed-design.md), and [Traceability](../../verification/traceability-matrix.md).
