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

## HAT-10C3-A — beneficiary and source-event readiness audit (2026-11-15)

**Audit result: source evidence is now present for all three C2 categories, but partner earning assessment is not yet safe to implement.** The remaining hard blocker is a verifiable, historically stable legal beneficiary and contract snapshot. This audit is documentation-only; it does not add schema, runtime, API, migration, assessment, or financial side effects.

### 1. Current source-event readiness

| Category | Authoritative source | Evidence-supported earning unit | Current assessment gate |
|---|---|---|---|
| Receiving | `HubIntakePackageAttribution` | One accepted package per intake | ACCEPTED only; source partner snapshot must be non-null and match the event-time hub owner. REJECTED, legacy booking-only intake and recovery intake are excluded. |
| Custody | `HubCustodyPackageEvent` OPENED + CLOSED | One completed interval per accepted package | Both events must reference the same accepted attribution, package, booking, leg, hub and partner snapshot; CLOSED must reference its OPENED event and a confirmed handover. |
| Hub assignment | `HubDriverAssignmentRequest` + `HubDriverAssignmentEvidence` | One qualifying accepted assignment per request/offer/assignment | Evidence must exist; partner snapshot must be non-null; accepted offer and committed assignment must match. Recovery, retries, rejected/expired offers and pending-payment reservations are excluded. |

The three source categories are now represented by stable database identities and append-only evidence. The database migrations add uniqueness and integrity triggers for package attribution, custody event pairing, and request/offer/assignment linkage. Source records remain operational evidence—not proof that a partner is entitled to money.

### 2. Beneficiary audit — BLOCKED

The current schema does not yet establish an immutable legal-payee identity:

- `TransportPartner.legalName` is nullable and mutable; `displayName` is not a legal beneficiary identifier.
- `verificationStatus = VERIFIED` and `verifiedAt` do not, by themselves, preserve which legal entity was verified or the evidence/revision supporting that verification.
- C2 evidence stores `partnerId` snapshots, but does not store a legal-name/beneficiary identity snapshot. A nullable `partnerId` is intentional for company-operated hubs and must never be converted into an external partner earning.
- The existing tariff resolver checks partner ACTIVE + VERIFIED, but does not require a non-empty legalName or resolve a versioned legal-beneficiary record.

**C3 gate:** an external partner assessment may be created only when the source event's non-null partner ID resolves to the contracting partner under the event-time agreement, and an authoritative verified legal-beneficiary identity is available. The assessment must snapshot the legal entity name and stable beneficiary identity/reference. If the partner is company-operated, missing, unverified, suspended, or identity-ambiguous, do not create an external partner assessment; route it to the separately defined company/internal accounting path or operational review. Do not infer a payee from the hub operator, hub manager, contact person, or physical hub.

### 3. Agreement and event-time contract audit — BLOCKED

- `PartnerAgreement` has an ID/reference, status, currency, effective dates and approval timestamp, but no immutable agreement revision or immutable legal-beneficiary snapshot.
- Its mutable status/effective dates and legacy JSON terms cannot alone prove which approved contract revision governed an event after later edits.
- `PartnerHubServiceRateCard` is versioned and has published/effective timestamps. The resolver selects by source event time, but the assessment must retain the resolved agreement/card/rate identifiers and all calculation inputs; it must not depend on mutable current joins to reconstruct an old earning.
- The current resolver returns the selected rate and matching dimensions, but it is not an earning assessment and does not return a complete immutable contract/beneficiary snapshot.

**C3 gate:** freeze or version the approved agreement terms relevant to hub-service entitlement and commission. An assessment must capture the exact agreement revision/reference, partner, legal beneficiary identity, agreement effective window/currency, rate-card version, rate-row ID, service unit, matching selectors, unit amount, source event time and policy version. Amendments must not rewrite historical assessment inputs. If the effective contract revision cannot be established unambiguously at the source event time, no assessment is created.

### 4. Category-specific eligibility gates

**Receiving**
- Require one ACCEPTED attribution for the exact package/intake.
- Require a non-null partner owner snapshot that is eligible under the effective agreement at `recordedAt`.
- Assess only the accepted package count proven by attribution rows; never multiply from booking package count without matching evidence.
- Reject legacy booking-only and recovery intakes.

**Custody**
- Require exactly one matching OPENED and one matching CLOSED event for the same accepted attribution.
- Use the CLOSED event's authoritative confirmed-handover timestamp as the completed-service event time; preserve the OPENED timestamp as interval evidence.
- Require the partner snapshot on both events to match the attribution and event-time agreement.
- Do not assess an open interval, rejected package, recovery intake, missing close, or partial release that the current booking-level release workflow cannot represent.
- One completed interval/package is the default unit; no per-day accrual and no separate sender storage charge for intermediate multi-leg custody.

**Hub-originated assignment**
- Require the exact append-only evidence row, not a request, offer or generic driver assignment.
- Require non-null partner snapshot for external partner entitlement.
- Use `assignedAt` as the source event time only after confirming the assignment is committed in ACCEPTED state and linked to the accepted offer.
- Exclude recovery execution, offers that were rejected/expired, retries, duplicates and pending-payment reservations.
- Do not merge the hub coordination entitlement with driver fare or driver payout.

### 5. Cross-cutting C3 implementation gates

1. **Beneficiary gate:** verified, non-empty legal beneficiary identity with a stable identity/revision reference; partner and agreement ownership must match the C2 source snapshot.
2. **Agreement gate:** one approved, effective agreement revision for the source event time; agreement currency must match the selected published hub-service rate card.
3. **Tariff gate:** exactly one active published card and exactly one winning rate row for the category/unit/hub/package/weight dimensions at event time. Missing or ambiguous resolution means no assessment.
4. **Evidence gate:** source-specific requirements above pass; source record IDs and timestamps are persisted in the assessment.
5. **Arithmetic gate:** integer minor units only; quantity is derived from qualifying source records; gross entitlement = unit amount × proven quantity; commission = gross × 500 / 10,000 under a named deterministic rounding policy. Snapshot the 500-bps rate and rounding-policy version.
6. **Idempotency gate:** database uniqueness must prevent more than one assessment for a source event + earning category + policy version, including concurrent workers and retries. A transaction must re-read/lock or otherwise safely claim the source and assessment identity.
7. **Immutability gate:** assessments are append-only. Corrections require explicit superseding/compensating records; never update an assessed amount or beneficiary in place.
8. **No-side-effect gate:** C3 creates only gross entitlement assessment records. No payable, commission balance, remittance, collection, payment, refund, customer platform fee, ledger, payout or settlement is activated.

### 6. Decision and next implementation sequence

**C3-A exit:** C2 evidence is available for all three categories, but beneficiary identity and agreement revision immutability are unresolved. Therefore C3-B schema design must include explicit beneficiary and contract snapshot strategy before any assessment table is added.

Recommended order:
- **C3-B:** design the legal-beneficiary identity/revision source and immutable agreement revision/snapshot contract; define database constraints and fail-closed cases.
- **C3-C:** design the immutable earning-assessment schema and source uniqueness keys.
- **C3-D:** implement receiving and completed-custody assessment paths.
- **C3-E:** implement qualifying hub-assignment assessment.
- **C3-F:** PostgreSQL-backed concurrency, uniqueness, immutability and arithmetic tests.

No assessment implementation should start by simply calling the current tariff resolver and inserting its returned rate. That would leave the legal payee and historical agreement revision under-specified.


## HAT-10C3-B — verified beneficiary and immutable agreement revisions

HAT-10C3-B implements the identity and contract snapshot prerequisites identified by C3-A. It deliberately does not create earning assessments.

### Verified beneficiary identity revisions

- Admins record a separately reviewed legal beneficiary identity through `POST /admin/transport-partners/:partnerId/beneficiary-identities`.
- The endpoint requires an active, already-verified transport partner, a legal name, beneficiary type and an auditable verification-evidence reference. Registered entities additionally require registration type and registration reference.
- Each submission creates a monotonically numbered identity revision with server-controlled verification/effective timestamps and the verifying admin actor. It does not infer identity from `TransportPartner.legalName`, display name, hub operator or contact person.
- Revisions are append-only at the PostgreSQL boundary. Corrections or changed legal identity require a new revision; the prior verified revision remains available for historical event-time resolution.
- The API stores evidence references, not uploaded identity documents or bank/payment credentials.

### Agreement approval snapshot

- Agreement activation now requires an eligible, previously verified beneficiary identity revision effective at activation time.
- Activation creates `PartnerAgreementRevision` version 1 in the same serializable transaction as the ACTIVE status transition.
- The revision captures the exact beneficiary identity revision, legal name and registration reference; agreement reference, currency, effective window and legacy typed contract-term fields; and the fixed 500-bps commission policy.
- A JSON terms snapshot provides a self-contained audit representation. The typed columns remain queryable and relationally constrained.
- Agreement revision rows and beneficiary identity revision rows are immutable through PostgreSQL triggers. Later partner profile edits or new identity revisions do not rewrite prior agreement snapshots.

### Compatibility and fail-closed behavior

Existing partners with only `verificationStatus = VERIFIED` but no beneficiary identity revision cannot activate a new agreement until an admin verifies and records the contracting beneficiary. This is intentional: historical legal identity cannot safely be fabricated from mutable profile fields. Existing active agreements are not backfilled or retroactively assigned an identity revision by this migration. They remain ineligible for C3 earning assessment until a separately reviewed, event-time-safe migration/backfill policy is approved.

C3-B does not add earning assessments, commission accruals, payables, platform fees, payment/refund actions, ledger entries, payouts or settlements.


## HAT-10C3-C — immutable earning assessment foundation

The assessment foundation adds `PartnerEarningAssessment` as a calculation-only, append-only record. It uses three typed nullable source relations—accepted package attribution, completed custody closing event, or committed hub assignment evidence—and a database check requires exactly one source whose category matches the relation. This avoids a polymorphic source ID that cannot be protected by ordinary foreign keys.

Each record snapshots the partner, verified beneficiary revision, approved agreement revision, published service rate card and exact rate row. The source event timestamp is checked against the beneficiary, agreement and rate-card effective windows. The source relation is checked against its authoritative package/hub/booking/leg/partner identity. The assessment stores integer minor-unit unit amount, quantity, gross entitlement, 500-basis-point commission, the `HALF_UP_MINOR_UNIT_V1` rounding policy and immutable JSON snapshots.

Database uniqueness protects each source identity and policy version; source-specific composite unique indexes prevent duplicate assessments for the same evidence and policy version while leaving room for a future, explicitly versioned reassessment policy. Updates and deletes are rejected. Corrections must be introduced through a future explicit compensating-assessment design, not by editing history.

This slice creates no assessment processors, commission balances, partner payables, remittance records, platform fees, payment attempts, refunds, ledger entries, payouts or settlements. No existing agreement or source event is backfilled. All three source categories remain gated on an explicit assessment service and PostgreSQL concurrency/integrity tests before any operational use.


## HAT-10C3-D — receiving earning assessment processor

The receiving processor is invoked inside the same serializable custody-confirmation transaction that persists accepted package attribution and opens its custody interval. It reads the persisted attribution rows; it does not infer package count from booking totals.

Eligibility is fail-closed. An assessment is skipped unless the attribution is ACCEPTED, the source partner is non-null and still matches an ACTIVE/VERIFIED partner, the receiving hub is ACTIVE and still owned by that partner, exactly one event-time approved agreement revision and beneficiary identity revision resolve, exactly one published/effective rate card resolves, and exactly one winning receiving rate row matches the package. Exact-hub rows take precedence over partner-wide rows; ambiguity at the winning specificity produces no assessment. No other partner, hub, currency, category, weight band, agreement or tariff is used as a fallback.

Each assessment records one accepted package, integer minor-unit gross entitlement, the revision's fixed 500-bps commission under `HALF_UP_MINOR_UNIT_V1`, and source, beneficiary, agreement and rate snapshots. The database's source/policy unique index is used with conflict-safe `createMany(skipDuplicates)`, so retries and concurrent confirmation attempts cannot create a second assessment for the same attribution and policy version. The assessment remains append-only.

This is calculation-only. It does not create a commission balance, partner payable, remittance, platform fee, payment, refund, ledger entry, payout or settlement. Ineligible or ambiguous commercial evidence does not block operational intake; it produces no partner assessment and remains visible for later operational review. Database integrity errors still abort the intake transaction.


## HAT-10C3-E — completed custody interval earning assessment

The processor runs inside the same serializable transaction that persists a confirmed hub-release handover and its package-level CLOSED events. The CLOSED event is the earning source; OPENED evidence establishes interval provenance but does not earn independently.

One accepted package produces at most one custody assessment per closing event and policy version. The processor validates the closing event against its OPENED event, accepted intake attribution, package, booking, leg, hub, partner snapshot and confirmed handover actor/time. It resolves the event-time approved agreement/beneficiary revision and exactly one published/effective rate card with exactly one winning CUSTODY / PER_CUSTODY_INTERVAL_PACKAGE rate row. Exact-hub rates take precedence; ambiguity fails closed.

The immutable snapshot retains both interval event identities/timestamps and handover references, package/hub attribution, beneficiary identity, agreement revision, rate card/rate row and integer-minor-unit calculation. The 500-bps commission uses HALF_UP_MINOR_UNIT_V1. Source/policy uniqueness and conflict-safe insertion make retries idempotent.

Recovery, rejected and legacy booking-only packages, incomplete intervals, company-operated hubs without an eligible external partner, and missing or ambiguous commercial evidence create no assessment. This is calculation-only: no commission balance, payable, remittance, platform fee, payment, refund, ledger, payout or settlement.
