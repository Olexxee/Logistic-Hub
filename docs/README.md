# Logistic Hub documentation index

This is the navigation entry point for backend engineering, product contracts, operations and evidence. Focused design, policy, audit and evidence documents are not interchangeable or equally authoritative.

## Start here

- [National logistics network architecture and implementation plan — v1.0](architecture/national-logistics-network-blueprint-v1.0.md) — approved operating direction, current-source baseline, national Nigeria geography model, domain boundaries, security controls, implementation phases and release gates. This is the target architecture; operational capabilities remain separately gated.
- [Recipient hub collection — Phase 1 implementation](architecture/recipient-hub-collection-phase-1.md) — booking and route foundation, exact handoff topologies, operational tariff locators and release gate.
- [Recipient identity and email-first collection authorization — Phase 2 v1.1](architecture/recipient-identity-email-first-phase-2-v1.1.md) — self-recipient support, accountless recipient contact snapshots, email-first authorization, existing Resend/outbox reuse, SMS extension boundary and custody-release security requirements.
- [Customer parcel handoff contract audit — current-source reconciliation](customer-parcel-handoff-contract-audit-cx-03d.md) — historical CX-03D findings plus the 2027-01-02 source reconciliation; use §15 for current sender/recipient contract status.

- [Parcel connection-fee administration — Phase 2H](canonical-pricing-administration-phase-2h.md) — admin management of the existing contracted-route PricingRule authority; no production pricing values are seeded.
- [Parcel commercial readiness diagnostics — Phase 2I](parcel-commercial-readiness-diagnostics-phase-2i.md) — read-only, independent diagnostics for connection fees, partner onboarding, agreements, rate cards and package coverage.

- [Implementation TODO](../TODO.md) — dependency-ordered runtime blocker and parcel-cancellation implementation backlog.
- [Application-wide architecture topology](engineering/application-topology.md) — backend architecture graph scope, module inventory, static analyzer and next graph layers.
- [Cross-repository system topology](engineering/system-topology.md) — backend, operational frontend, Customer frontend, database, external systems and cross-repository contracts.
- [Cross-repository API contract topology](engineering/cross-repository-contract-topology.md) — reconciles frontend API call sites against OpenAPI and mounted Express routes.
- [Cross-system authorization topology](engineering/cross-system-authorization-topology.md) — links frontend route guards, API call sites, OpenAPI security requirements and backend endpoint security signals.
- [Cross-system lifecycle topology](engineering/cross-system-lifecycle-topology.md) — reconciles documented state machines with Prisma enums and source/test evidence.
- [Lifecycle domain inventory and prerequisite ordering](engineering/lifecycle-domain-inventory-and-prerequisite-order.md) — maps all 37 unmodeled status/state enums across 48 model fields into separate lifecycle domains and a candidate prerequisite-first workflow order.
- [Cross-domain prerequisite DAG](engineering/cross-domain-prerequisite-dag.md) — source-derived conditional ordering across identity, geography, pricing, quotes, execution, custody and settlement, including path-specific payment bootstrap gaps.
- [Cross-system deployment topology](engineering/cross-system-deployment-topology.md) — maps repository, CI, Vercel, Render, Neon and embedded-worker dependencies.
- [Cross-system failure propagation topology](engineering/cross-system-failure-propagation-topology.md) — maps shared failure domains, provider impacts, worker retries and affected capabilities.
- [Initial application topology findings](engineering/application-topology-findings-2026-12-01.md) — first measured coupling clusters, runtime worker finding and review sequence.
- [Prisma model ownership audit](engineering/model-ownership-audit.md) — candidate repository ownership, direct access and transaction-boundary inventory.
- [Initial model ownership findings](engineering/model-ownership-findings-2026-12-01.md) — measured multi-module writes and route-layer persistence findings.
- [Layer dependency audit](engineering/layer-dependency-audit.md) — repository/service/controller/route import boundaries and candidate violations.
- [Initial layer topology findings](engineering/layer-topology-findings-2026-12-01.md) — measured route-to-service imports and cross-module dependency review.
- [Workflow and state-machine topology](engineering/workflow-state-machine-topology.md) — documented booking, ride, assignment, delivery-leg and activation graphs.
- [Initial workflow topology findings](engineering/workflow-topology-findings-2026-12-01.md) — measured transition coverage, expected retry cycle and remaining workflow graphs.
- [HTTP route topology](engineering/http-route-topology.md) — mounted Express routers, endpoint registrations and file-level handler dependencies.
- [Route security topology](engineering/route-security-topology.md) — effective mount/router/route middleware signals and endpoint-level security review candidates.
- [External integration topology](engineering/external-integration-topology.md) — provider configuration, endpoint hosts, network call sites, webhook routes and security gates.
- [Runtime event topology](engineering/runtime-event-topology.md) — durable event producers, outbox/webhook consumers, retries, dead-letter paths and embedded worker lifecycle.
- [Operational status](operational-status.md) — dated repository and deployment evidence with explicit verification boundaries.
- [Technical foundation](technical-foundation.md) — runtime, architecture and implementation conventions.
- [Foundation decisions](foundation-decisions.md) — durable product and engineering decisions.
- [API contracts](api-contracts.md) and [OpenAPI specification](openapi.yaml) — public backend contract.
- [Database integrity](database-integrity.md) — persistence, migrations and integrity constraints.
- [Operational workflows](operational-workflows.md) — cross-domain workflows.
- [Frontend contract readiness](frontend-contract-readiness.md) — backend/frontend contract alignment.

## Domain documentation

### Identity, security and governance

- [Authentication](authentication.md)
- [Admin authorization foundation](ADM-01-admin-authorization-foundation.md)
- [Platform-admin account protection](ADM-01B-platform-admin-account-protection.md)
- [Platform-admin / partner separation](ADM-10C-platform-admin-partner-separation.md)
- [Partner membership actor/target separation](ADM-10B-partner-membership-actor-target-separation.md)
- [Identity, onboarding and executor-eligibility topology](engineering/identity-eligibility-onboarding-topology.md) — driver KYC, partner membership/contracts, hub approval and integration-client prerequisites.
- [Reasoned hub-admin mutations](ADM-10D-reasoned-hub-admin-mutations.md)
- [Workspace authorization contract](workspace-authorization-contract-wsp-02.md)
- [Admin audit coverage](admin-audit-coverage.md)

### Geography and serviceability

- [GEO-MULTI-01 — Service-zone geographic scope](geo-multi-01-service-zone-lga-scope.md) — additive schema and compatibility migration for explicit multi-LGA service-zone scope.
- [GEO-MULTI-02 — Admin scope and readiness](geo-multi-02-admin-scope-readiness.md) — transactional LGA association administration and fail-closed readiness while booking resolution is pending.
- [Geography and route-pricing readiness](geo-readiness-and-route-pricing-audit.md)
- [Geography and serviceability topology](engineering/geography-serviceability-topology.md) — canonical administrative boundaries, service zones, route availability, hubs and activation prerequisites.
- [Service-zone boundary contract](geo-02-boundary-contract.md)
- [Coordinate-to-zone resolution](geo-03-coordinate-service-zone-resolution.md)
- [Service-zone readiness](geo-04-service-zone-readiness-audit.md)
- [Shared geographic intelligence architecture](geo-09-shared-geographic-intelligence-architecture.md)
- [Controlled administrative identity mapping](geo-08a-controlled-administrative-identity-mapping.md)
- [Boundary dataset attestation](geo-08b-controlled-dataset-attestation.md)
- [Attestation snapshot freshness](geo-08c-attestation-snapshot-freshness.md)
- [Controlled operational-zone activation](geo-09-controlled-operational-zone-activation.md)
- [Scoped provisional administrative geography](geo-10-scoped-provisional-administrative-geography.md)
- [Pending Nigeria crosswalk import](geo-11-pending-nigeria-crosswalk-import.md)
- [Reviewed scoped boundary resolution and service-zone activation](geo-12-reviewed-scoped-boundary-resolution.md)
- [Canonical administrative identity without mandatory boundary inference — GEO-14](geo-14-canonical-administrative-identity.md) — GEO-14A audit, GEO-14B parcel, GEO-14C Passenger Ride, GEO-14D Integration Quote and GEO-14E Partner Price Comparison; separates customer-confirmed State/LGA identity, physical coordinates, serviceability, quote revalidation and dispatch freshness.
- [Canonical Geography for Integration Quote Sessions — Phase 2E](canonical-integration-quote-geography-phase-2e.md) — canonical State/LGA quote identity, corridor pricing and the GEO-14D boundary-independent service-zone resolver.
- [Lagos and Ekiti boundary activation readiness — GEO-13](geo-13-lagos-ekiti-boundary-activation-readiness.md) — retained historical boundary-first audit plan; its mandatory polygon-inference direction is superseded by GEO-14.
- [Nigeria reference geography](nigeria-geography-reference-data.md)
- [Boundary diagnostics runbook](nigeria-boundary-diagnostics-runbook.md)
- [Geography evidence and adjudication records](geography/)

### Customer, booking and fulfilment

- [Sender-to-delivery workflow](sender-to-delivery-workflow-readme.md)
- [Customer delivery-option selection](customer-delivery-option-selection.md)
- [Customer booking pricing contract](customer-booking-unified-pricing-contract.md)
- [Quote, pricing and route-prerequisite topology](engineering/quote-pricing-route-topology.md) — pricing authorities, route modes, quote snapshots, tariff prerequisites and integration quote flow.
- [Shipment quote lifecycle](customer-shipment-quote-lifecycle.md)
- [Quote acceptance and stale-state policy](sfw-05-quote-acceptance-stale-state.md)
- [Customer parcel handoff contract audit — CX-03D](customer-parcel-handoff-contract-audit-cx-03d.md) — source-verified handoff contract, staged backend implementation, route/quote integrity, dispatch and future recipient collection authorization.
- [CX-03D-C route topology and custody readiness](customer-parcel-handoff-route-custody-readiness-cx-03d-c.md) — source-verified dispatch/custody constraints, standard sender hub-intake requirements, phased route integration and recipient-collection boundary.
- [CX-03D-C2 sender hub-drop-off route and pricing contract](customer-parcel-hub-dropoff-route-pricing-contract-cx-03d-c2.md) — exact same-State and cross-State hub-origin topologies, quote/tariff invariants, custody/dispatch requirements and acceptance tests.
- [Parcel booking geography consistency](engineering/parcel-booking-geography-consistency.md)
- [Operational basics](operational-basics.md)

### Drivers, dispatch, custody and hub operations

- [Driver and vehicle operations](driver-vehicle-operations-readme.md)
- [Driver operations and LGA coverage separation](engineering/driver-operations-lga-coverage-separation-plan.md) — source-backed boundary, booking-geography prerequisite, staged migration plan and dispatch acceptance criteria.
- [Driver LGA coverage implementation](engineering/driver-lga-coverage.md) — additive driver/LGA/service coverage contract, API, audit and migration boundaries.
- [Booking endpoint canonical State/LGA identity](engineering/booking-endpoint-lga-identity.md) — persisted endpoint geography contract, database integrity constraints, compatibility and migration safeguards.
- [Driver assignment lifecycle](driver-assignment-lifecycle-policy.md)
- [Assignment and dispatch topology](engineering/assignment-dispatch-topology.md) — three driver-matching lanes, offer/assignment transitions, executor selection, expiry and route-aware cancellation risks.
- [Driver dispatch](driver-dispatch-drv-05a.md)
- [Driver assignment execution](driver-assignment-execution-drv-05b.md)
- [Hub custody recovery](driver-hub-custody-recovery-drv-05c-d.md)
- [Customer transport partners audit and API contract](customer-transport-partners-audit-and-api-contract.md) — public partner directory, comparison pricing, canonical endpoint identity and directed corridor-rate integration.
- [Partner and custody execution topology](engineering/partner-custody-execution-topology.md) — partner assignment, physical custody handovers, hub intake, recovery and paid-cancellation execution boundaries.
- [Hub-assisted execution readiness](hub-assisted-execution-readiness-design.md)
- [HAT dispatch automation policy](hat-dispatch-automation-policy.md)
- [Operations control centre](phase-3d-operations-control-centre.md)

### Pricing, payments and settlement

- [Payment ledger](payment-ledger.md)
- [Financial lifecycle topology](engineering/financial-lifecycle-topology.md) — maps payment collection, refunds, driver payouts, partner payables, settlement batches, manual operational settlements and ledger posting from current source.
- [Canonical pricing administration and readiness — Phase 2G](canonical-pricing-administration-readiness-phase-2g.md) — canonical State/LGA platform tariff authoring, independent route availability and fail-closed corridor readiness.
- [Platform-operated route pricing](platform-operated-route-pricing.md)
- [Platform route weight bands](platform-route-weight-bands.md)
- [Platform route tariff assessment](platform-route-tariff-assessment.md)
- [Pricing route integrity remediation](pricing-route-integrity-remediation.md)

### Integrations and infrastructure

- [Integration contracts](integrations/)
- [Email delivery](email-delivery.md)
- [Embedded worker polling](embedded-worker-polling.md)
- [Async events, notifications and exception topology](engineering/async-events-notifications-exceptions-topology.md) — transactional email outbox, integration webhooks, operational cases and embedded worker startup.
- [Production runtime environment contract](production-runtime-env-contract.md)
- [Production database migration](production-database-migration-prisma-to-neon.md)
- [Staging Admin bootstrap](staging-admin-bootstrap.md)

## Evidence, audits and historical records

Dated production, staging, route-permission, implementation and test audits; geography source-lineage, geometry, crosswalk, adjudication and human-review records; migration/deployment evidence; and phase-specific acceptance records are retained as evidence. They are not deleted merely because a later implementation supersedes their recommendations.

A historical report must retain its original date, commit, scope and verification status. When superseded, add a pointer to the newer authoritative document; do not silently rewrite history.

## Documentation authority and cleanup rules

When documents disagree, use this order:

1. Current code, database schema and enforced tests for what is implemented.
2. Current approved foundation/product decisions and explicit governance policies for intended behavior.
3. Stable API/OpenAPI contracts for external interfaces.
4. Current module policies and operational runbooks.
5. Dated audits and acceptance records for what was observed at that time.
6. Historical design notes and superseded implementation plans.

This ordering does not permit code to silently override an approved safety or governance policy. A policy conflict must be surfaced and resolved explicitly.

For every implementation phase:

- Update the root README only when system-wide orientation, commands or current status materially change.
- Update the relevant module document when its contract, dependencies, state transitions or operational procedure changes.
- Add dated audit records only when they preserve reproducible evidence or a meaningful decision.
- Mark superseded documents and link their replacement.
- Remove a document only after confirming it has no unique policy, evidence, migration, source provenance or decision value and no inbound links.
- [Recipient Hub Collection — Atomic Physical Release (Phase 2)](architecture/recipient-hub-collection-atomic-release-phase-2.md)
