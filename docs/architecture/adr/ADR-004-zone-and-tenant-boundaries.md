# ADR-004: Separate Tenant Grants from Zone Routing

**Status:** Implemented in source; multi-zone deployment evidence pending.

**Requirements:** FR-01–FR-03, QR-01.

**Context:** A zone match tells the Worker where to write, not who may write. Ordered iteration can choose a parent zone when a more specific delegated zone also matches.

**Decision:** Resolve the longest matching DNS-label suffix (or configured fallback when none matches), then require an exact or strict suffix grant for the authenticated client and enforce protected-label rules. Keep the provider token in a Worker secret and scope it to configured zones.

**Alternatives:** A single zone per Worker (simpler, but increases deployments for multi-zone operators); first configured match (configuration-order dependent); grant entire zone access to each client (does not meet per-host tenant scope).

**Consequences:** Administrators maintain both zone maps and grants. A zone fallback is routing only, not an implicit authorization. A provider token has wider privileges than a client token; treat the Worker secret and deployment path accordingly.

**Follow-up:** Verify exact/suffix behavior and nested zone routing against controlled accounts before expanding an environment's zone map. See [Traceability](../../verification/traceability-matrix.md).
