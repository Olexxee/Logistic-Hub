# HAT-10C-A — Earning source and implementation readiness audit

**Status:** Source audit and implementation sequencing only. No schema, migration, runtime, API, tariff publication, earning assessment or financial activation is included in this slice.

**Prerequisites:** HAT-10A commercial policy and HAT-10B typed tariff design are merged. This audit verifies whether the current operational records can support the immutable earning snapshots defined by HAT-10B.

## 1. Decision

Do not implement earning assessments against the current source records yet. The three earning categories are not currently backed by complete, authoritative source-event identity:

- Receiving and custody records are booking/leg-level, not package-attributed.
- Hub driver assignment recovery records identify a hub involved in a recovery, not a chargeable hub-originated driver-assignment service.
- HAT-10C1 now persists the typed partner hub-service rate-card domain and ADMIN governance API. HAT-10C2 source attribution and HAT-10C3 earning assessment remain unimplemented.
- A verified TransportPartner may still have no legalName, so verification status alone is insufficient to create a legal-beneficiary snapshot.

Creating an assessment now would require inventing package quantities, inferring a hub assignment from a recovery, or resolving a rate that does not exist in persisted data. All are prohibited by HAT-10A/B.

## 2. Source audit

### 2.1 Receiving

Current source: `HubIntakeRecord` plus `HubIntakePackageAttribution`.

The original audit found that `HubIntakeRecord` was booking/leg/hub-level and had no package identity. HAT-10C2's receiving slice now adds an explicit child attribution for every `ParcelBookingPackage` on a package-bearing booking. Each package receives exactly one ACCEPTED or REJECTED decision per intake, recorded with the receiving operator and server timestamp.

Composite foreign keys bind the attribution, intake and package to the same `parcelBookingId`; a unique intake/package key prevents duplicate decisions. A package-bearing booking cannot complete ordinary hub intake until every declared package has exactly one decision. Rejected packages require a reason and cannot qualify for a receiving entitlement. The database prevents silent update or deletion of attribution records.

Legacy bookings with no `ParcelBookingPackage` rows remain operationally receivable, but no package identity is inferred and no package-based earning evidence is created. Safety-recovery intake creation remains a separate recovery workflow and does not automatically create receiving earning evidence.

**Remaining:** receiving evidence is not an earning assessment, and it does not prove a completed custody interval. Both remain separate C2/C3 gates.

### 2.2 Custody

Current source: `CustodyHandover`.

It records booking, delivery leg, optional hub, releasing and receiving parties, confirmation status, evidence and timestamps. It has no package attribution. `HubIntakeRecord.releasedAt` is also booking/leg/hub-level and is not a substitute for a verified package-level custody interval.

**Conclusion:** a completed custody interval per package cannot be established. Do not infer a package count from booking data, and do not create a custody entitlement from an unconfirmed handover or a timestamp alone.

### 2.3 Hub driver assignment

Current source candidates:

- `DriverAssignment` has delivery-leg and driver lifecycle timestamps, but no `hubPointId` or immutable hub actor/source attribution.
- `HubPointOperator` identifies hub membership and `canDispatch`, but does not create an assignment event.
- `DriverAssignmentHubRecovery` links a source assignment to a hub and records recovery receipt. This is a recovery/custody exception, not evidence that the hub sold or completed a driver-assignment coordination service.
- `PartnerDeliveryAssignment` is a transport-partner leg assignment. It is not a hub-operated driver assignment and must not be repurposed.

**Conclusion:** no existing record is a qualifying hub driver-assignment event. Do not create an earning from a hub recovery, assignment retry, driver offer or generic DriverAssignment row.

### 2.4 Tariff and beneficiary

- HAT-10B was documentation-only. HAT-10C1 adds `PartnerHubServiceRateCard` and `PartnerHubServiceRate` as separate Prisma models, with a dedicated lifecycle enum and PostgreSQL migration.
- `PartnerAgreement` supplies partner, status, currency and effective dates, but `custodyClaimsTerms` is untyped JSON and is not a tariff source.
- `PartnerRateCard/PartnerRate` is directed transport pricing; `PlatformOperationalTariff` is customer/platform pricing. Neither is a valid substitute.
- `TransportPartner.legalName` is nullable. `verificationStatus = VERIFIED` without a non-empty legal-name/beneficiary snapshot is insufficient to identify the legal payee.
- `HubPoint.partnerId` is nullable. A hub without a verified partner owner cannot produce an external partner earning.

**Conclusion:** tariff resolution and beneficiary capture must be implemented before assessments. Missing legal beneficiary identity must fail closed.

## 3. Required HAT-10C implementation sequence

| Sub-slice | Scope | Exit condition |
|---|---|---|
| HAT-10C1 | **Implemented:** typed persistence; ADMIN draft/create-rate/publish/retire/read API; inherited agreement currency; versioning; audit; serializable publication; selector ambiguity checks; deterministic read-only resolver | Published cards are immutable; exact hub scope wins; ambiguous or missing matches fail closed. CI and migration execution remain to be verified. |
| HAT-10C2 | Add package-attributed receiving and custody evidence, plus a distinct hub-originated assignment event with actor, hub, delivery leg, outcome and qualifying milestone | Each source event has a stable identity, authoritative event time, immutable package/hub/partner attribution and auditable evidence |
| HAT-10C3 | Implement immutable partner earning assessments and idempotent source-event uniqueness | Assessment snapshots source, beneficiary, agreement/card/rate, quantity, gross amount and 500-bps commission calculation; no financial posting |

These are sequential gates, not parallel features. C3 must not begin until C1 and the relevant C2 source category have passed their own tests.

HAT-10C2 receiving package attribution is implemented in this PR slice. Package-level custody intervals and hub-originated assignment provenance remain outstanding.

## 4. HAT-10C1 — tariff persistence requirements

Implement the HAT-10B design as a separate domain:

- Agreement-bound `PartnerHubServiceRateCard`, monotonically versioned per agreement, with DRAFT/ACTIVE/RETIRED lifecycle, currency and effective interval.
- Typed `PartnerHubServiceRate` rows with category, unit, positive integer minor-unit amount, optional exact hub scope, package category and weight selector.
- Exact hub-specific row wins over partner-wide row; ambiguity at the winning specificity fails closed.
- Agreement, partner and hub must be active/eligible at the rate's effective event time.
- Card currency must equal agreement currency; card effective interval must be contained by agreement interval.
- Published cards and rows are immutable. Any change requires a new version.
- ADMIN-only audited lifecycle operations; publication requires a reason and actor.
- Prevent overlapping active cards and ambiguous matching rows transactionally; use database constraints for uniqueness that can be expressed structurally.
- Do not add rate-card endpoints to customer, partner-member or hub-operator roles.

No rate should be seeded or published as part of implementation. Empty tariff configuration must produce no earning.

## 5. HAT-10C2 — operational evidence requirements

### Receiving package evidence

Add an explicit child attribution from one intake record to one or more `ParcelBookingPackage` rows. Each accepted package must be explicit; rejected/unaccepted packages must not earn. Enforce same-booking consistency and unique package attribution within an intake. Preserve legacy booking-level intake records as non-assessable until package attribution is recorded; do not backfill guessed package links.

### Custody interval package evidence

Add explicit package attribution to the custody interval's opening intake and closing confirmed handover/release. Require the same package, booking, hub and custody owner across the interval. A package interval can be assessed once only after valid completion. Intermediate multi-leg custody remains partner-compensated but must not create a sender storage charge.

### Hub driver assignment event

Create a distinct event record for hub-operated assignment coordination. It must bind the exact hub, authorized hub actor, partner owner, delivery leg, driver assignment and qualifying lifecycle milestone. Record prior assignment/reassignment references and reason where applicable. Offers, failed attempts, retries and recoveries are not qualifying events. A reassignment is not a second earning unless the agreement and event model explicitly establish a separate chargeable service.

## 6. HAT-10C3 — immutable assessment requirements

Every assessment must persist:

- unique source type + source record identity (database-enforced idempotency);
- booking, leg, hub and package identity where applicable;
- authoritative source event time and evidence/approval references;
- partner ID and non-empty legal beneficiary identity snapshot;
- hub owner/partner snapshot;
- agreement ID/reference/status/effective interval/currency;
- rate-card ID/version/published time and rate-row ID/matching dimensions;
- category, unit, unit amount, integer quantity and evidence basis;
- gross partner entitlement in integer minor units;
- commission rate in basis points (500), deterministic commission amount and rounding policy version;
- immutable assessment timestamp and actor/system attribution.

Use BigInt for money and exact integer arithmetic. The assessment is an immutable calculation record only. It must not create a payable, commission balance, remittance, platform fee, payment attempt, refund, ledger entry, payout or settlement batch.

Concurrent duplicate assessment requests must return the existing assessment or a deterministic conflict; they must never create a second earning. Corrections require a separately audited superseding/reversal design, not mutation of the original snapshot.

## 7. Test gates

- Published card immutability and version sequencing.
- Concurrent publication produces at most one active applicable card.
- Agreement/card effective-window and currency mismatch rejection.
- Exact-hub precedence; ambiguous exact-hub match fails even if a partner-wide row exists.
- Wrong-owner hub, suspended partner, inactive hub and missing legalName fail closed.
- Package attribution cannot cross bookings; one package cannot be accepted twice for the same intake event.
- Custody completion requires matched package and confirmed release/handover; duplicate close/replay earns once.
- Hub assignment event requires an authorized hub operator and the configured qualifying milestone; recovery, retries, rejected offers and reassignment duplicates do not earn.
- Event-time rate selection remains stable after later card, partner or hub changes.
- Gross amount and 500-bps commission use integer arithmetic.
- Concurrent assessment requests for one source event create exactly one immutable assessment.
- No payment, collection, payable, ledger, payout, settlement or provider side effects.

PostgreSQL-backed concurrency and constraint tests are required for the relevant invariants; mocked unit tests alone are not sufficient.

## 8. Explicit non-goals

This audit and sequencing slice does not implement schema, migrations, APIs, Admin UI, source-event changes, tariff publication, assessments, commission subledger, partner remittance, customer platform-fee collection, payables, payouts, ledger posting, settlement, provider calls, staging or production changes.

HAT-10A commercial policy remains unchanged: the 5% commission is separate from the customer platform fee; direct hub collection does not discharge the platform fee; intermediate multi-leg storage is not separately charged to the sender; and driver compensation remains separate from hub assignment entitlement.


## 7. HAT-10C1 implementation boundary

HAT-10C1 adds a dedicated `PartnerHubServiceRateCard` and `PartnerHubServiceRate` schema domain. It does not reuse `PartnerRateCard`, `PartnerRate`, `PlatformOperationalTariff` or the legacy `custodyClaimsTerms` JSON.

The Admin API is mounted under `/api/v1/admin`:
- `GET/POST /partner-agreements/:agreementId/hub-service-rate-cards`
- `GET /hub-service-rate-cards/:rateCardId`
- `POST /hub-service-rate-cards/:rateCardId/rates`
- `POST /hub-service-rate-cards/:rateCardId/publish`
- `POST /hub-service-rate-cards/:rateCardId/retire`

Currency is inherited from the agreement. The canonical service units are enforced by the service layer: receiving uses `PER_ACCEPTED_PACKAGE`, custody uses `PER_CUSTODY_INTERVAL_PACKAGE`, and driver assignment uses `PER_QUALIFYING_ASSIGNMENT`. Driver-assignment rates cannot carry package selectors.

Hub-specific rates must reference a hub owned by the agreement partner. Publication requires an active, verified partner and active agreement, an effective card window contained within the agreement, matching currency, at least one rate, active hub ownership for hub-scoped rows, and no overlapping selectors at the same hub specificity. Concurrent publication uses serializable transactions and rejects overlapping active card windows. Publication never retires a non-overlapping future or historical card.

The exported read-only resolver selects exactly one active card for the supplied partner and event time, prefers one matching exact-hub row over partner-wide rows, and fails closed for missing or ambiguous matches. It returns the agreement/card/rate identifiers and integer-minor-unit amount. It creates no earning assessment, commission accrual, payable, ledger entry, payment, refund, payout or settlement.

HAT-10C1 does not solve all source-readiness gaps in section 5. The HAT-10C2 receiving slice now provides package-attributed intake evidence; package-level custody intervals and hub-originated assignment evidence remain mandatory prerequisites. No earning assessment may be built directly on booking-level intake or recovery records.


## HAT-10C2 receiving package attribution implementation

The receiving slice introduces `HubIntakePackageAttribution` as an append-only operational evidence child of `HubIntakeRecord`.

- Each package receives exactly one ACCEPTED or REJECTED decision per intake; rejected packages require a reason.
- Every declared package on a booking must be represented exactly once before a package-bearing booking can complete hub intake.
- Composite foreign keys bind both the intake and package to the same `parcelBookingId`; a unique intake/package key blocks duplicate attribution.
- The evidence records the receiving operator, hub ID, partner-owner ID snapshot and authoritative server timestamp. Composite foreign keys also bind each attribution to the intake's exact hub. The same transaction creates the intake, attributions, confirmed handover and audit event.
- Hub intake list/read surfaces expose the recorded decisions and package identity.
- Legacy bookings with no `ParcelBookingPackage` rows remain operationally receivable, but no package attribution is inferred and they remain ineligible for package-based earning.
- No earning assessment, tariff resolution, commission, payable, customer fee, payment or settlement is created.

This is only the first C2 source category. Package-level custody intervals and explicit hub-originated driver assignment provenance remain separate implementation gates.


## HAT-10C2 package-level custody interval implementation

The custody interval slice adds append-only OPENED/CLOSED package events. OPENED is recorded only for ACCEPTED package attributions and shares the transaction that confirms the receiving hub intake. CLOSED is recorded only when a confirmed outbound hub handover releases the active intake. Both events retain package, booking, delivery leg, hub and partner-owner snapshot identifiers, the event actor, source handover and authoritative handover confirmation timestamp.

A hub release fails closed if any accepted package attribution is missing its unmatched opening event. Rejected packages never open custody intervals. Recovery intakes and legacy booking-level intakes without package attribution remain outside package-based custody assessment. Because outbound release is currently booking-level, all accepted packages in that intake close together; partial-package release is not represented. This is source evidence only and creates no tariff resolution, earning assessment, commission, payable, customer storage charge or payment.


## HAT-10C2 — hub-originated driver assignment evidence implementation

The hub-originated assignment slice adds two separate append-only source records:

- `HubDriverAssignmentRequest` captures the exact origin hub, booking, delivery leg, partner owner snapshot (nullable for company-operated hubs), operator user, hub-operator membership, request-time operator role and active/dispatch-enabled permission snapshot, and authoritative request time. It is created only for delegated hub dispatch of a non-recovery HAT operational-tariff leg.
- `HubDriverAssignmentEvidence` captures the exact request, accepted offer, committed driver assignment, booking, delivery leg, hub, partner owner, operator, membership, driver, vehicle and assignment timestamp.

Each offer created by that request carries the request ID. When the driver accepts the fixed-payout offer, the assignment and evidence are created in the same transaction. The PostgreSQL request trigger verifies and freezes the operator role and active/dispatch-enabled permission at request time. The acceptance path locks and rechecks that the hub remains active, the operator membership is still active and dispatch-enabled, and the hub's current partner owner still matches the request-time snapshot. If any of those checks fail, assignment acceptance fails closed.

PostgreSQL foreign keys, unique source identities and integrity triggers enforce the request/offer/assignment linkage and append-only behavior. One request can produce at most one qualifying evidence row; offer and assignment identities are also unique. Evidence requires an accepted offer and an assignment in the committed `ACCEPTED` state with matching booking, leg, driver, vehicle and timestamp.

Recovery execution is explicitly excluded. An offer request, rejected/expired offer, driver proposal, retry, pending-payment reservation or custody-recovery action is not a qualifying hub assignment. A hub without a partner owner may have operational evidence, but it cannot produce a partner earning until beneficiary eligibility is established separately.

This slice creates operational evidence only. It does not resolve a rate, assess an earning, create commission, payable, customer fee, ledger entry, payment, payout or settlement. HAT-10C3 remains gated on all C2 source categories and beneficiary readiness.
