# ADR-002: D1 for Enrollment, KV for Grants and Legacy Users

**Status:** Implemented in source; migration acceptance pending.

**Requirements:** FR-08, FR-09, QR-01, QR-03, QR-05.

**Context:** A KV-only read/modify/write sequence did not atomically count invite attempts, consume an invite and store the winning credential. Existing KV deployments still need to serve their enrolled clients.

**Decision:** Use a guarded D1 state transition for redemption and attempts; retain legacy KV credentials and KV hostname grants. A bounded, matching retry recovers the same D1 credential if the initial response was interrupted. Successful enrollment itself grants no name.

**Alternatives:** Retain the KV-only flow (no transaction for enrollment); use a Durable Object (would require a separate lifecycle and operator tooling); migrate every credential and ACL now (larger cutover without addressing a current need for strongly consistent grants).

**Consequences:** Add a D1 binding and migration. Outstanding KV invites must be reissued. Both stores are needed for post-cutover recovery. Revocations via KV may propagate asynchronously. Documented retry is not a general credential-reset mechanism.

**Follow-up:** Exercise migration, restoration, and two-writer redemption in staging. See [Deployment](../../operations/installation-and-deployment.md).
