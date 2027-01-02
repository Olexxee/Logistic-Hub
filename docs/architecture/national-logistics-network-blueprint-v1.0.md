# Logistic Hub national logistics network architecture — v1.0

**Status:** Draft for architecture review. Product direction selected; implementation scope is not yet approved.
**Version:** 1.0
**Date:** 2 January 2027
**Reference market:** Nigeria
**Repositories audited:** `Olexxee/Logistic-Hub`, `Olexxee/logistic-frontend`, `Olexxee/logistichub`
**Audit basis:** Current `main` source and documentation. This document does not claim a fresh production database or authenticated browser acceptance.

## 1. Product and operating decisions

| Decision | Direction |
|---|---|
| Operating model | Multi-operator logistics network orchestrator |
| Recipient collection | Accountless by default; recipient platform account is not required |
| Customer segments | Individuals and businesses |
| Geographic ambition | National Nigerian data and architecture; phased activation based on verified operational readiness |
| Cash on delivery | Deferred until payment, payable and settlement controls are stable |

National architecture is not nationwide service availability. A state, LGA, service zone, hub or corridor must not be represented as serviceable merely because its reference record exists or an activation flag is set.

The platform coordinates customer demand, independently operated transport capacity, hubs, delivery legs, custody transfers, pricing, payments and exceptions. Legal obligations must be allocated according to actual platform activities, contracts and custody responsibilities; the word “orchestrator” does not itself determine or remove Nigerian courier licensing obligations.

## 2. Non-negotiable domain invariants

1. A **shipment** is the physical consignment; a **booking** is its commercial arrangement.
2. A **quote** is a time-limited offer for a specific fulfilment configuration and route snapshot.
3. A **delivery leg** is one executable segment. One shipment may have multiple legs and different operators, drivers, vehicles and hubs.
4. An **assignment** identifies an executor for a leg. Assignment is not custody.
5. A **custody event** records physical responsibility or an evidenced handover. It is not a generic booking status update.
6. A **hub visit/intake** records a parcel's physical arrival, storage/readiness and release at a hub. It is distinct from a delivery leg and custody handover.
7. **Recipient authorization** establishes permission to release a particular parcel. It is not the same as proof that the parcel was physically released.
8. A **financial transaction** records collection, refund, payable, remittance or reconciliation. It must not be inferred from an operational status.
9. Geographic identity, service-zone coverage, route availability, commercial pricing, capacity and executor eligibility are separate gates.
10. A public capability flag or displayed price does not prove that a shipment can be accepted, executed or delivered.

Do not collapse these concepts into one generic shipment status history.

## 3. Current implementation baseline

The following findings were checked against current source. “Foundation exists” does not mean the complete customer or operational journey has passed production acceptance.

| Domain | Current source baseline | Gap / boundary |
|---|---|---|
| Booking and quotes | Parcel booking, draft update, quote assessment, multiple quote options and quote acceptance | Customer handoff combinations are not all wired through the full lifecycle |
| Multi-leg execution | Delivery-leg model, route planner, driver and partner assignment foundations | Route topology must be extended for recipient hub collection |
| Partner commerce | Partner agreements/revisions, rate cards and partner rates | Partner and corridor coverage still depends on real onboarding and rate data |
| Finance | Payment, refund, payable, settlement batch and reconciliation foundations | COD is not part of this version; end-to-end payment release gates remain separate |
| Hubs | Hub points, operators, public services, intake, disposition and custody records | Configured collection capability is not equivalent to recipient release readiness |
| Geography | Country/State/LGA, canonical identity, service zones, availability, route availability and tariffs | National reference-data validity and operational coverage must be measured separately |
| Recipient | Booking-scoped name/phone; recipient handoff enum and hub reference in Prisma | Public create/update schemas and frontend types do not expose recipient selection |
| Accountless release | CX-03D proposal and reusable hub eligibility helper | No collection challenge/OTP implementation or accountless custody authorization |
| Compliance | Driver verification, partner verification, role and hub operator controls | No complete operator-licence, insurance, commodity-policy or claims domain identified |
| Business customers | Integration-client shipment foundations and customer booking foundations | A complete merchant organization, bulk-dispatch and consolidated-billing product is not established by these alone |
| Resilience | Durable database state, outbox/webhook and embedded worker foundations | Offline field-operation synchronization and conflict-resolution workflow not established |

### 3.1 Specific recipient findings

The Prisma `ParcelBooking` model already contains `recipientHandoffMode` and `recipientHubPointId`, plus a relation to the selected recipient hub. The recipient enum includes `DOORSTEP_DELIVERY` and `HUB_COLLECTION`.

However:

- `createParcelBookingSchema` currently accepts sender handoff fields, not recipient handoff fields.
- The inspected customer booking request/response TypeScript types expose sender handoff but not recipient handoff.
- `validateParcelHandoffHubEligibility()` understands both sender and recipient hub selection, but its source comment explicitly says it is not wired to the public booking API until route planning, quote snapshots, acceptance and custody execution support it.
- The route planner contains sender hub-drop-off route modes; the complete recipient collection topology is not implemented.
- Current custody recipient-party validation requires an active platform user with a verified phone matching the booking recipient phone. This cannot be bypassed to implement accountless collection.
- Hub discovery exposes `supportsCollection`, and the Customer Explore surface can display that configured flag. That flag alone does not establish booking, intake, authorization or release capability.

### 3.2 Documentation drift to reconcile

- CX-03D's opening status and early source description predate the current sender hub-drop-off implementation. Preserve the historical audit date, but add a dated current-source reconciliation.
- CX-03D section 12 remains a future accountless OTP proposal. Its suggested limits are not approved production policy.
- CBP-05 contains an old “review branch / merge pending” status followed by a later implementation update. Replace the current status with a mainline-verified status and preserve the historical update.
- Customer-facing source remains present in the operational frontend as legacy/compatibility surfaces, while `logistichub` is documented as the target Customer repository. Migration ownership and parity must be explicit before new customer work is split between repositories.
- Cross-repository topology documentation records that automated contract reconciliation is skipped when the read-only token for the private frontend repositories is absent. This remains a governance/CI coverage gap.

## 4. Target bounded contexts

| Context | Owns | Must not own |
|---|---|---|
| Identity and access | Users, sessions, roles, organization/hub/partner memberships, scoped permissions | Shipment custody or commercial pricing |
| Geography and serviceability | Country/state/LGA identity, service zones, boundaries, availability and directed route permissions | Partner prices or executor assignment |
| Network and compliance | Operators, partner contracts, hubs, drivers, vehicles, licences, insurance evidence and capability approval | Customer quote totals |
| Booking and shipment | Customer intent, sender/recipient snapshots, package facts and booking lifecycle | Delivery-leg execution or custody authority |
| Quote and commercial | Customer offer, partner rates, platform fees, tariff version and quote snapshot | Physical custody |
| Execution and dispatch | Delivery legs, assignments, manifests, capacity and execution snapshots | Recipient authorization |
| Hub operations and custody | Intake, storage, sorting, readiness, custody handovers, release and exception disposition | Quote acceptance or payment truth |
| Recipient authorization | Booking-scoped collection challenge, recipient contact snapshot reference, verification and revocation | General recipient account identity |
| Payments and settlement | Payment attempts, ledger, refunds, partner payables, batches and reconciliation | Operational delivery completion |
| Support, claims and risk | Cases, evidence, claims, investigations, incident and recovery decisions | Silent mutation of shipment/custody history |
| Business logistics | Business accounts, memberships, bulk requests, manifests, account pricing and billing | Individual user identity as the sole business authority |
| Analytics and integrations | Read models, partner events, audit/reporting projections and external adapters | Authoritative state transitions |

Keep module ownership aligned with the existing database → service → controller → validator architecture. Do not introduce a monolithic “logistics service” that owns every domain.

## 5. Nigeria national geography and network model

### 5.1 Administrative reference versus operational coverage

Model the hierarchy as:

`Country → State/FCT → LGA → ServiceZone → Hub / Address`

The administrative directory provides canonical identity. A service zone is an operational coverage unit and may be statewide or LGA-specific according to the existing policy. A hub is a physical operating point associated with a service zone.

Keep these independent:

- Administrative boundary dataset and provenance.
- Canonical State/LGA identity.
- Service-zone boundary and LGA membership.
- Effective service availability.
- Directed origin-to-destination route availability.
- Customer tariff or partner rate.
- Actual operator, vehicle, driver and hub capacity.
- Compliance and custody readiness.

### 5.2 National coverage policy

The data model and reference-data validation must be capable of representing all 36 states and the FCT. This is not a requirement to activate every state at launch.

For each service zone, expose a readiness result with independently evaluated gates:

1. Canonical administrative identity is resolved and current.
2. Service zone and any required boundary evidence are valid.
3. The relevant service availability window is effective.
4. A compliant operator/hub/driver path exists for the requested service.
5. Directed route topology is executable.
6. Commercial pricing is effective and covers the shipment.
7. Capacity is available or a documented non-reserving capacity policy applies.
8. Custody and exception processes are operational.
9. Support and incident escalation are assigned.

The customer-facing serviceability response should distinguish “not covered”, “temporarily unavailable”, “no eligible provider”, “unpriced route”, “capacity unavailable” and “compliance blocked”. Do not collapse all blockers into a generic inactive-zone error.

### 5.3 Activation versus availability

A service-zone activation must not silently activate every route, partner, hub, commodity or handoff mode. Likewise, a hub's `supportsCollection` flag must not enable customer collection until the complete collection workflow passes its readiness gates.

## 6. Parcel fulfilment topology

Customer intent and internal route modes are separate. The following four combinations are the required customer-level contract:

| Sender intent | Recipient intent | Required physical topology |
|---|---|---|
| Address pickup | Doorstep delivery | Sender pickup → transport/transfer legs → recipient final mile |
| Hub drop-off | Doorstep delivery | Sender-selected origin hub → transport/transfer legs → recipient final mile |
| Address pickup | Hub collection | Sender pickup → transport/transfer legs → recipient-selected destination hub |
| Hub drop-off | Hub collection | Sender-selected origin hub → transport/transfer legs → recipient-selected destination hub |

Each combination needs explicit same-State and cross-State planning. Same-State does not automatically mean one driver leg; cross-State does not automatically require a final-mile leg.

Rules:

- Selected hubs are physical custody endpoints, not display preferences.
- Revalidate hub status, service zone, endpoint geography, public action, package categories, partner/operator verification and effective service availability at booking/draft validation, quote assessment, quote acceptance and relevant execution transitions.
- Quote snapshots must pin customer intent, selected hubs, route topology, provider/partner, commercial source and pricing components.
- A changed or unavailable selected hub invalidates the quote and requires a fresh customer choice. Never silently substitute another hub.
- A route with no local driver leg must not be rejected by dispatch rules that assume every route has a local pickup leg.
- The quote's collection, hub-handling, transport, destination collection and final-mile amounts must each map to an explicit tariff/rate authority. Existing quote columns are not proof that all combinations are correctly priced.

## 7. Accountless recipient collection security

Accountless collection must not be implemented by weakening current authenticated custody-party checks.

Target flow:

1. Sender provides recipient name and normalized mobile number as a booking-scoped contact snapshot.
2. Shipment reaches the selected destination hub and is recorded through existing hub intake.
3. Hub operator records the parcel as ready for collection under the authorized hub workflow.
4. Authenticated hub operator initiates a collection challenge scoped to booking, delivery leg, hub, recipient phone snapshot and collection action.
5. A cryptographically random, short-lived code is delivered to the booking recipient phone through an approved transactional messaging adapter.
6. Hub operator verifies the code. The backend atomically consumes the challenge and creates the recipient release/custody record.
7. A retry returns the same completed outcome; concurrent attempts cannot create duplicate release events.

The OTP is evidence of current access to the recorded phone, not KYC or proof of legal identity.

### 7.1 Required security controls

- Store only a keyed hash/HMAC of the code; never persist or log plaintext.
- Enforce expiry, attempt limits, resend cooldown and aggregate rate limits across challenges.
- Use atomic state transitions and idempotency for verification and custody release.
- Bind authorization to one booking, leg, hub, recipient contact snapshot and action.
- Require active membership and hub-scoped permission for challenge issuance and verification.
- Do not expose the code to sender APIs, public tracking, analytics or ordinary logs.
- Provider failure, timeout, expiry or phone mismatch must leave the parcel in custody.
- Phone changes after hub intake or challenge issuance require a controlled, reason-coded recovery process and revocation of outstanding challenges.
- Do not add a normal manual bypass. Any exceptional recovery needs separate dual-control and audit design.
- Define data retention, PII masking, provider security, delivery receipts and incident handling before selecting an SMS provider.

The 5-minute expiry, five attempts, 60-second resend cooldown and three sends per hour recorded in CX-03D are candidate values only. They require threat-model and provider review before approval.

Keep the authorization challenge separate from the durable custody handover. Authorization proves permission; the handover proves the physical transfer.

## 8. Business customer model

Support individuals and businesses without making a business merely a user with a special role.

The business capability should eventually include:

- Business account and legal/trading profile.
- Organization membership and scoped roles.
- Multiple authorized senders and shipment creators.
- Saved pickup locations and delivery preferences.
- Contract/customer-specific pricing where approved.
- Bulk booking and shipment manifests.
- Consolidated invoices and account statements.
- Business returns and claims.
- API integration credentials and webhook subscriptions as a separate integration concern.

Do not treat `IntegrationClient` as proof that the merchant portal, organization access model and billing workflow already exist.

## 9. Deferred and later domains

These are explicit exclusions from the first recipient/parcel completion work:

- Cash on delivery, agent cash collection and merchant remittance.
- Full warehouse inventory and fulfilment.
- Cold-chain and sensor-monitored transport.
- Customs and cross-border shipment execution.
- Air/multimodal freight orchestration.
- Advanced rural aggregation and scheduled linehaul.
- Automated insurance underwriting or claims payout.

However, the architecture must leave clear extension points for operator licensing, goods-in-transit insurance, commodity restrictions, incident handling, claims, offline field events and capacity management. These should be separately designed before the corresponding services are sold.

## 10. Versioned implementation plan

### Phase 0 — Baseline and documentation reconciliation

**Goal:** one authoritative current-state baseline before new domain implementation.

- Reconcile CX-03D with current sender handoff source.
- Update CBP-05's status and retain dated historical implementation notes.
- Clarify customer repository ownership and legacy compatibility boundaries.
- Record current OpenAPI/schema/frontend parity for sender and recipient handoff.
- Audit current tests and migrations for recipient fields and hub capability behaviour.
- Confirm the exact current production schema and migration ledger before any DB change.

**Exit gate:** documented source-to-contract matrix with no stale claim presented as current behavior. No production mutation.

### Phase 1 — Complete Parcel Delivery handoff contract

**Goal:** make all four sender/recipient intent combinations coherent from draft to accepted quote and executable delivery plan.

- Extend create/update schemas and frontend request/response types for recipient handoff.
- Validate recipient hub selection using the existing transaction-scoped eligibility foundation.
- Implement route planning for same-State and cross-State recipient collection.
- Pin both handoff intents and selected hubs in quote snapshots.
- Revalidate selected hubs and topology at quote acceptance.
- Map each topology to explicit pricing authorities.
- Ensure dispatch and custody support plans without an inappropriate local pickup or final-mile leg.
- Keep unsupported customer options disabled until backend readiness is complete.

**Exit gate:** integration tests cover all four combinations, same-State and cross-State variants, stale hub/quote changes, package-category mismatch, no-leg/one-leg/multi-leg routes and idempotent acceptance.

### Phase 2 — Accountless recipient authorization and hub release

**Goal:** allow a non-user recipient to collect a parcel without weakening custody integrity.

- Complete threat model and abuse/rate-limit policy.
- Select and validate the transactional SMS provider and delivery adapter.
- Add short-lived challenge persistence and lifecycle.
- Add hub-operator challenge issue and verification endpoints.
- Atomically consume challenge and record recipient release.
- Implement phone-change, resend, expiry, provider-failure and recovery policies.
- Add customer tracking projection and hub-operator UI without leaking the code.
- Add concurrency, abuse, authorization and audit tests.

**Exit gate:** no account required; no release before hub intake/readiness; unauthorized operator cannot issue/verify; concurrent valid submissions produce one release; failed delivery never authorizes collection.

### Phase 3 — National network and compliance readiness

**Goal:** make nationwide coverage measurable and safe to activate incrementally.

- Audit national State/FCT/LGA reference-data completeness and provenance.
- Build operator licence and licence-scope evidence lifecycle.
- Model goods-in-transit insurance and applicable coverage windows.
- Add commodity restriction policy and shipment declaration gates.
- Reconcile hub/operator/driver/vehicle compliance with service eligibility.
- Improve serviceability diagnostics and activation readiness reports.
- Define offline-safe field event capture and synchronization design.
- Add coverage quality and service-level metrics.

**Exit gate:** no zone is called operational solely because it is active; every enabled service has an eligible operator path, effective pricing, capacity policy, custody and exception handling.

### Phase 4 — Business logistics

**Goal:** support repeatable merchant and business operations.

- Business account and membership model.
- Multi-user access and role scope.
- Bulk shipment creation and manifests.
- Contract pricing and consolidated billing.
- Returns, exchanges and business claims.
- Business-facing support and reporting.

**Exit gate:** a business can safely create, authorize, track and reconcile multiple shipments without relying on manual single-booking workflows.

### Phase 5 — Specialized and international services

Design and implement as separate products with their own commercial and compliance contracts: COD, warehousing, cold-chain, customs, air freight and multimodal freight. Do not add them as optional flags to the ordinary parcel workflow.

## 11. Release and quality gates

Every phase must pass:

- Backend regression and focused domain tests.
- PostgreSQL integration tests for transaction, concurrency and integrity behavior.
- Prisma schema/migration validation.
- OpenAPI and mounted-route contract validation.
- Cross-repository API/type parity.
- Authorization tests across CUSTOMER, HUB_OPERATOR, PARTNER_OPERATOR, DRIVER, SUPPORT and ADMIN boundaries.
- Audit-event and idempotency tests for all sensitive mutations.
- Exact deployment commit verification.
- Authenticated browser acceptance for relevant workspaces.
- Explicit production data and provider side-effect review.

No feature is “complete” merely because its schema, endpoint, UI or deployment exists.

## 12. Architecture decisions still requiring review

1. Legal and regulatory allocation of responsibilities between Logistic Hub and independent operators.
2. Exact recipient OTP threat controls and SMS provider.
3. Whether hub collection requires a live capacity reservation or a controlled non-reserving intake policy.
4. Customer-facing business organization and membership authority.
5. Operator licence categories and evidence required for each service/territory.
6. Whether insurance is operator-level, shipment-level or both, and how liability is apportioned across custody intervals.
7. National administrative data completeness and the criteria for verified versus provisional operational coverage.

## 13. Explicit non-goals of v1.0

- No immediate schema rewrite or replacement of the existing booking/custody/partner/settlement domains.
- No nationwide activation by default.
- No COD implementation.
- No recipient account requirement.
- No manual recipient-release bypass.
- No claim that a public hub collection flag guarantees an operational collection journey.
- No customer-visible provider, price, ETA or capacity that is not backed by current authoritative data.

## 14. Change control

This document defines target architecture and implementation sequencing. It does not supersede current code or API contracts as evidence of implemented behavior.

Any material change to the domain boundaries, custody invariants, authorization model, pricing ownership or national activation policy should be recorded as a new version or an explicit decision record. Phase-specific implementation documents must link back here and record the source commit, migration, tests, deployment and acceptance evidence.
