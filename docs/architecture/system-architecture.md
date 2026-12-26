# System Architecture

The service sits between low-trust DDNS clients and a provider token with DNS write access. The key boundary is **authentication plus a hostname grant** before any provider operation. Enrollment, DNS authority, and release tooling have separate responsibilities. See the [vision](../vision.md) for scope and the [detailed design](detailed-design.md) for the concrete implementation.

## System context

```mermaid
flowchart LR
    Client[Router or updater] -->|HTTPS DDNS request| Worker[Cloudflare Worker]
    Browser[Enrollment browser] -->|HTTPS invite submission| Worker
    Worker -->|Lookup and DNS batch| DNS[Cloudflare DNS API]
    Worker -->|Grants, settings, throttling, audit| KV[Workers KV]
    Worker -->|Enrollments and new credential hashes| D1[Cloudflare D1]
    Worker -.->|Optional block notification| Hook[Operator webhook]
    Admin[Administrator via Wrangler] --> KV
    Admin --> D1
    Pipeline[GitHub Actions] -->|Migrate, bind and deploy| Worker
```

Cloudflare's control plane and resolvers are external. The Worker does not declare downstream visibility or become the DNS authority. Store provider credentials in the Worker and deployment environment, not on clients. An administrator with direct Cloudflare access is outside the router authorization boundary. A wrapper that uses the connecting-IP feature must preserve a trustworthy edge IP signal.

## Component ownership and dependencies

| Component | Owns | Allowed dependencies and boundary |
|---|---|---|
| Worker entry point | Routing by host/path, protocol responses, selection of one zone, conversion of inputs to record intent | Orchestrates policy and adapters. Does not implement provider mutation or write enrollment state. |
| Credential and grant policy | Credential checks, IP throttling, authorization by exact hostname or strict subdomain with protected-label enforcement | Reads KV and, for new identities, D1. Grants never imply account or provider token access. Hostname rule evaluation is colocated with DNS utilities in source. |
| DNS reconciliation | Lookup, validation, planning, batch submission and reply confirmation | Receives an authorized hostname/zone and typed intent. Does not parse credentials, select deployment targets or establish client authorization. |
| Onboarding | Invite validity, redemption, same-credential recovery, and enrollment events | Uses D1 for a transactional update, KV for legacy identity/block checks and best-effort audit. Does not grant hostnames or mutate DNS. |
| Administration | Target selection, issuing invites, editing grants, seeding settings and reading audit entries | Wrangler uses explicit account and binding identifiers. Separate from the public request path. |
| Delivery | Local checks, migrations, staging deployment, smoke checks, production deployment, and separate npm publication | Staging must use a distinct Worker and isolated data and zone resources. Package publication has independent triggers and does not deploy the Worker. |

Maintain dependency direction: client → entry point → policy and adapters → platform. Keep the provider adapter blind to router credentials, and keep onboarding independent of DNS mutation. The deployed Worker is one unit; these boundaries do not imply separate microservices.

## Authority and consistency

| State | System of record | Consistency and failure effects |
|---|---|---|
| DNS `A`/`AAAA` at a selected hostname | Cloudflare DNS | One provider batch per changed request. Earlier lookups and external writers are not locked by the batch. Resolver caches and edge visibility can lag. |
| Active invites, attempts, new credential hashes and retry state | D1 onboarding table | A guarded update pairs credential creation with invite consumption. SQL predicates enforce expiry and reject stale invite revisions. Retain D1 across rollback. |
| Hostname grants, legacy credential records, runtime settings and zone map | KV | Changes can take time to propagate. A credential can be valid while its grant remains unavailable or stale at a given edge. |
| DDNS IP counters, block entries and onboarding audit | KV | Best-effort/expires; not a global exact counter or durable audit trail. Optional webhook delivery is not guaranteed. |

## Deployment and support boundaries

- Pull requests exercise local-runtime checks. On eligible `main` runs, staging executes first; production only becomes eligible after staging success. Set GitHub production environment restrictions and approvals separately; they are not supplied by the source workflow alone.
- Separate Worker names, KV IDs, D1 IDs, and non-overlapping zone names/IDs. Scope tokens independently. Sharing an account does not authorize sharing the bound resources.
- Keep runtime source dependency-free; Cloudflare bindings and platform behavior are external dependencies. Local tests cannot establish observations about production routing, edge latency, eventual consistency, or DNS propagation.

## Risks and open decisions

| Risk | Mitigation or evidence needed | Suggested reviewer |
|---|---|---|
| Multiple writers change the same hostname or exceed an advisory zone ceiling | Assign one owner per name; treat projected count as a preflight policy, not a concurrency guarantee. | DNS administrator |
| Timely grant withdrawal across edge locations is operationally important | Measure propagation in staging; do not promise immediate KV revocation. Evaluate stronger consistency if the business requirement changes. | Operator and security reviewer |
| Cutover or rollback separates D1 users from their KV grants | Preserve both stores; rehearse forward recovery and a post-cutover update check. | Release maintainer |
| Coverage gaps for legacy firmware or production capacity | Establish a supported-client matrix and measure edge behavior before setting objectives. | Product owner and operator |

See the [Decision Records](adr/README.md), [Deployment Guide](../operations/installation-and-deployment.md), and [Test Strategy](../verification/test-strategy.md).
