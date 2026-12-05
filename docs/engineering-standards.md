# Engineering standards

Every ticket is built to this document. Decisions: see [docs/adr/](adr/) (0001–0012) and [docs/architecture.md](architecture.md).

# System design reference

Read by `/kickoff` Stage B; copied into each project as part of `docs/engineering-standards.md` so
every ticket is built to the same standard the owner approved.

**The standard**: a well-engineered, maintainable, sustainable, scalable, production-ready product
end to end. The principles are applied, not performed. Every decision is the **simplest one that
meets a written requirement**; added complexity must name the requirement that forces it. Design
*for* scale (stateless tiers, clean seams, swappable adapters); do not *build* for scale nobody has
(no Kubernetes, sharding or microservices for a launch measured in hundreds of users).

Depth per area follows the product's requirements and blast radius, never the calendar. An area
that does not apply gets one line saying why.

## 1. Requirements (write as numbers; mark each known + source, or assumed + how to validate)

- **Functional**: core user flows, demo loop first
- **Load**: users and requests at launch and at 100×; read/write ratio; peak vs average (spikes, events)
- **Latency**: p95 target for the core flow; which steps may be slow (and therefore async)
- **Availability and durability**: uptime target, acceptable data loss (RPO), recovery time (RTO)
- **Data**: volume and growth; shape (relational, documents, time series, vectors, blobs); the
  consistency each kind needs (money, auth, inventory: strong; feeds, analytics: eventual is fine)
- **Security and compliance**: PII and the law that applies (GDPR, India's DPDP, ...), hackathon IP rules
- **Global**: regions, languages, currencies, time zones, data residency, accessibility
- **Budget**: monthly ceiling at launch and at 100×
- **Feedback loops**: local fast check ≤ 2 min, PR CI ≤ 5 min, environment reset ≤ 2 min (adjust
  per project; a slow loop is paid on every ticket, every rebase and every proof)

## 2. Principles (close every design with a one-line check per principle)

| Principle | Means here |
|---|---|
| Separation of concerns | each module owns one responsibility |
| Loose coupling | modules talk through interfaces or events, never each other's tables |
| High cohesion | related data and behaviour live in the same module |
| Abstraction / information hiding | small public interface, internals private; adapters hide vendors |
| KISS | simplest design that meets the written requirements |
| DRY | one implementation per rule, shared through packages, not copy-paste |
| YAGNI | no speculative *infrastructure*; product features are never YAGNI'd for time |

Where a principle is deliberately not applied, say why.

## 3. Decision areas

For each: **decision · why (cite a requirement or the domain model) · rejected alternative · cost to reverse**.

1. **Architecture style and boundaries**: modular monolith by default; split a deployable service
   only for a different scaling, runtime or failure profile, and justify the number of services.
   Module boundaries follow the domain model. Dependencies point inward: the domain core has no
   framework or I/O imports; adapters live at the edges. Name the shared core package.
2. **Data**: SQL vs NoSQL **per kind of data**, decided from access patterns and consistency.
   Relational with transactions (Postgres) is the default; document/key-value only when access is by
   key and the schema is genuinely fluid; search, vector, time-series or cache stores only when a
   real query needs them. Name the system of record per entity, managed vs self-hosted, migrations
   tool, indexes for the core queries, backups/point-in-time recovery, retention.
   **CAP**: where the design chooses consistency and where availability under partition, and why.
3. **API and contracts**: REST, GraphQL or RPC and why; typed schemas shared by client and server;
   versioning; idempotency keys on mutating endpoints; pagination; one error format; rate limits.
4. **Sync vs async and events**: which work runs in requests and which in background workers; the
   queue/bus; publishing state changes without loss or duplication (transactional outbox); delivery
   guarantees, idempotent consumers, retries with backoff, dead-letter handling, versioned event
   contracts; how the UI sees changes live.
5. **Frontend**: rendering strategy per route (static, server, client) and why; data fetching and
   cache; client state kept minimal; design system and tokens; performance budget (Core Web Vitals:
   LCP, INP, CLS); mobile-first responsive; WCAG 2.2 AA; error, empty and loading states for every
   screen; optimistic updates only where rollback is defined.
6. **Scalability and performance**: stateless app tier scaling horizontally behind a load balancer
   (vertical first only where cheaper and the ceiling is known); caching with an explicit
   invalidation rule, only for measured hot reads; connection pooling; CDN for static assets;
   **the scaling story as arithmetic**, not adjectives.
7. **Reliability and resilience**: every single point of failure with its redundancy or accepted
   risk; timeouts on every outbound call; retries with jitter; circuit breakers; graceful
   degradation when a dependency (LLM, RPC, third-party API) is down; health and readiness checks;
   backpressure and rate limiting for spikes; design for peak and cascading failure, not the average.
8. **Security (defense in depth)**: a short STRIDE threat model of the core flow; token-based
   authentication; role-based authorization enforced server-side (row-level where data is shared);
   encryption in transit and at rest; secrets in a manager, least-privilege service accounts;
   validation at every trust boundary; OWASP Top 10; dependency and secret scanning in CI; audit log
   for sensitive actions; minimum PII.
9. **AI and agents**: if the product uses LLMs or agents, decide every area in
   `agent-architecture.md`.
10. **Modules**: for each module the profile enables, decide every area in
    its reference when the product touches that area (see the module's `MODULE.md`).
11. **Observability and operations**: structured logs with correlation IDs; metrics (RED for
    services, USE for resources); tracing across services and events; SLOs with alerts on the core
    flow; error tracking.
12. **Delivery and maintainability**: infrastructure as code, proportionate: the platform's own
    declarative config, migrations and one idempotent setup script by default; Terraform/Pulumi
    only when the number of cloud resources justifies it; a local stack mirroring production
    with one command (`make up` / `make down`); CI (lint, typecheck, tests, secret scan) and CD with
    rollback; config from the environment (12-factor); testing strategy (unit for the domain,
    integration against real dependencies in containers, contract tests for APIs and events, e2e for
    the core flow); lockfiles and pinned versions; ADRs for decisions; repository licence that
    satisfies the hackathon rules. **Fast feedback**: CI caches dependencies (lockfile-keyed cache
    or a prebuilt image) and keeps slow suites off the PR path; integration spikes record real
    responses that tests replay, so live runs are reserved for claims that need them; each worker
    gets its own isolated environment (sandbox, namespace, seed) instead of one shared world.
13. **Cost and sustainability**: monthly cost at launch and at 100×; free tiers used; lock-in avoided
    where it is cheap to avoid; a small dependency count.
14. **Global readiness**: i18n from day one, time zones and currencies, latency for distant regions,
    data residency, accessibility.

## 4. Architecture rules for every ticket

- State change and its event are written in one transaction (outbox); consumers are idempotent
- No slow or background work inside a request
- Domain core imports no framework, SDK or I/O; vendors sit behind adapters
- Every outbound call has a timeout; retries use backoff with jitter
- Authorization is enforced server-side, never only in the UI
- Input is validated at every trust boundary
- A new architectural decision gets an ADR in `docs/adr/` before the code that depends on it

# On-chain (Solana) reference

Read by `/kickoff` Stage B when anything is on-chain; copied into the project's
`docs/engineering-standards.md` when it applies. The coding rules themselves live in
the parent folder's rule files, if any (for example anchor, rust, typescript, pinocchio); keep the relevant ones loaded.
Verify every SDK and CLI version on the day through the solana-dev MCP or the registries.

## Decision areas

For each: **decision · why · rejected alternative · cost to reverse**.

1. **On-chain vs off-chain**: put on-chain only what needs trustlessness, composability, custody or
   public verifiability; everything else stays off-chain. Name the system of record for each piece
   of state and how the two stay consistent (indexer, events).
2. **Framework**: Anchor by default (IDL, client generation, team speed); Pinocchio only where CU or
   binary size is a measured constraint.
3. **Account model**: every account type, its size and rent, who pays, who can close it; PDA seed
   schemes documented with prefixes that cannot collide; canonical bumps stored; realloc policy.
4. **Instructions and access control**: each instruction's signers, `has_one`/constraint checks,
   owner and PDA validation, checked arithmetic; CPI targets fixed (`Program<'info, T>`); accounts
   reloaded after CPIs that modify them; events emitted for every state change.
5. **Tokens**: SPL Token vs Token-2022 and which extensions (transfer hooks, fees, metadata), and why.
6. **Oracles and external data**: provider (e.g. Pyth), staleness and confidence checks, behaviour
   when the feed is stale.
7. **Upgrade and admin**: upgrade authority (a multisig such as Squads for anything with user
   funds), admin keys and their scope, the plan to freeze or hand over.
8. **Keys and custody**: users sign with a wallet adapter; agents and services use scoped keypairs or
   a multisig/spending-limit account; no hot key controls user funds without a limit.
9. **Transactions**: compute budget and priority fees from simulation, size limits and address lookup
   tables, blockhash expiry and retry/confirmation strategy, commitment level per read.
10. **RPC and indexing**: provider (e.g. Helius) with a fallback; rate limits; webhooks or streaming
    instead of polling; how the indexer recovers missed slots.
11. **Clients**: web3.js 1.x with Anchor, or `@solana/kit` for new non-Anchor code; generated
    clients from the IDL.
12. **Testing and release**: LiteSVM or Mollusk unit tests, Surfpool integration against real state,
    fuzzing (Trident) for value-moving instructions; devnet first; mainnet only with the owner's
    explicit confirmation; verifiable builds; `/audit-solana` and `/profile-cu` before deploy.

## Rules for every ticket

- No `unwrap()`/`expect()` and no unchecked arithmetic in program code
- Every account validated (owner, signer, PDA with stored bump)
- PDA seeds and deployed addresses recorded in `.dev-refs.md`
- Devnet before mainnet; mainnet deploy only after explicit owner confirmation
