# HAT-09 — Package-attributed additional hub operations

**Status:** HAT-09A schema foundation prepared for review. No additional-handling charge is enabled.
**Relationship to HAT-08:** HAT-08B/HAT-08D staging acceptance remains deferred. Existing ER-05 implementation and CI coverage provide source-level evidence for the execution/dispatch boundaries, but do not constitute operational acceptance. HAT-09 proceeds independently so the remaining domain gap can be implemented without waiting on staging connectivity.
**Production impact:** None. This work does not authorize production migration, tariff publication, customer charge collection, payment/refund activation, payout, partner payable or settlement.

## 1. Verified gap

The HubAdditionalOperation record is linked to a booking, delivery leg and hub, but not to the exact ParcelBookingPackage records processed. The shared operational-tariff assessment deliberately returns REQUIRES_OPERATIONAL_REVIEW for completed operations because a weight-banded handling tariff cannot be safely matched without package attribution.

Both ordinary customer and integration quote paths currently pass an empty handling-operation list to the initial quote assessment. This work must not retrofit an additional handling charge into an already accepted quote or silently change its historical amount.

## 2. Domain contract

1. An additional operation belongs to exactly one parcel booking, one delivery leg and one hub. The existing composite delivery-leg/booking relation remains authoritative.
2. Each operation must explicitly identify one or more packages from that same booking. A leg-level operation without package-level attribution is not billable.
3. Package attribution is an immutable evidence record. A mistaken selection is corrected by cancelling the operation and creating a new operation with a new idempotency key; rows are not edited or deleted.
4. Attribution stores the package category, measured weight and available dimensions as a snapshot. Future pricing must use that snapshot, not mutable current package fields.
5. The operation's existing lifecycle remains mandatory: operational authorization, explicit customer authorization, then completion by identified actors. Incomplete, cancelled or unauthorized operations are never chargeable.
6. Tariff matching is exact to HUB_HANDLING, hub, operation type, package category, currency, effective window, weight band and any configured dimensions. Each attributed package is matched independently. The charge is the sum of the matched per-package amounts using BigInt minor units; no proportional allocation or per-booking averaging is allowed.
7. Ordinary intake, inspection, normal storage, custody handover and release remain non-billable. Only the explicitly catalogued SPECIAL_SORTING and REPACKAGING operations can enter this additional-operation flow.
8. A missing or ambiguous tariff, missing package measurement, missing attribution, or incomplete evidence fails closed and routes to operational review.
9. An additional operation creates a separate post-acceptance charge proposal/snapshot. It must not rewrite the accepted shipment quote. Customer disclosure and authorization are required before any later collection workflow.
10. This workstream does not activate collection, ledger posting, refunds, driver payouts, partner payables or settlement.

## 3. HAT-09 slices

| Slice | Scope | Exit condition |
|---|---|---|
| HAT-09A | Package-attribution schema and database integrity | Same-booking composite foreign keys, immutable package attribution, schema and migration checks pass |
| HAT-09B | Operation lifecycle API | Authorized hub operator can request against explicit packages; operational and customer authorization and completion are separately enforced and audited |
| HAT-09C | Package-level handling assessment | Exact per-package tariff matching and immutable incremental charge snapshot; no mutation of original quote |
| HAT-09D | Financial activation review | Separate approval of customer collection, ledger treatment, refunds and reconciliation; not included in HAT-09A–C |

## 4. HAT-09A data model

HubAdditionalOperationPackage joins one operation to one package and records:
- operation ID, package ID and booking ID;
- package category, positive measured weight and optional positive dimensions as a snapshot;
- attribution timestamp.

Composite unique keys on (id, parcelBookingId) for both the operation and package permit composite foreign keys through the join table. These constraints make it impossible to attach a package from another booking to an operation, even if an API validator is bypassed. The join table's composite primary key prevents duplicate attribution of the same package to one operation.

PostgreSQL rejects UPDATE and DELETE of attribution rows. A correction requires cancellation and a new operation rather than rewriting evidence. The database checks reject blank categories, non-positive weights and non-positive supplied dimensions.

HAT-09A does not yet add an operation API or charge calculation. Those belong to HAT-09B and HAT-09C.

## 5. Required regression coverage

- One operation can attribute multiple packages from its own booking.
- Duplicate package attribution to one operation is rejected.
- A package from another booking cannot be attached to an operation.
- An operation from another booking cannot be paired with the package.
- Blank category, non-positive weight and invalid dimensions are rejected by database constraints.
- UPDATE and DELETE of attribution rows are rejected.
- Existing ordinary intake/custody remains non-billable.
- Existing completed-but-unattributed operations remain REQUIRES_OPERATIONAL_REVIEW.
- Existing customer and integration quote snapshots remain unchanged.
- No payment, ledger, refund, payout or settlement records are created.

## 6. Release boundary

A passing migration-validation or CI run proves schema/test correctness only. It does not prove that the migration has been applied to staging or production. No environment migration or production operation is part of this PR.
