# ADR-001: Explicit DNS Intent and One Provider Batch

**Status:** Implemented in source; live acceptance pending.

**Requirements:** FR-04–FR-07, QR-02.

**Context:** A single-address legacy update does not imply that the other address stopped working. Independent writes also made it possible to return an error after only one family took effect.

**Decision:** Model each family as preserve, set or clear. Validate the entire write plan, canonicalize comparable IPs, reject ambiguous touched families, and submit one Cloudflare DNS batch if the plan changes records. Check both provider success and returned operation counts.

**Alternatives:** Treat omission as deletion (incompatible with single-address clients); issue individual writes and compensate (rollback itself can fail or overwrite an external writer); support multiple records in each family (no reliable target identifier in a DynDNS2 request).

**Consequences:** Clear must be intentional. Provider transaction confirmation does not make edge propagation atomic or settle a lost response. No-change detection assumes a stable state between lookup and write.

**Follow-up:** Confirm mixed update/clear and repeated no-op behavior against an isolated live zone. See [test strategy](../../verification/test-strategy.md).
