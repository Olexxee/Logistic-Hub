# HAT-09 — Package-attributed additional hub operations

**Status:** HAT-09A and HAT-09B merged. HAT-09C package-level tariff assessment is implemented on a feature branch for CI review. No additional-handling charge collection or financial posting is enabled.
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
| HAT-09B | Operation lifecycle API | Active hub operator requests against measured packages in confirmed hub custody; a different hub manager approves; the booking sender explicitly consents; completion requires both approvals and evidence; cancellation is audited |
| HAT-09C | Package-level handling assessment | Exact per-package tariff matching and immutable incremental charge snapshot; no mutation of original quote |
| HAT-09D | Financial activation review | Separate approval of customer collection, ledger treatment, refunds and reconciliation; not included in HAT-09A–C |

## 4. HAT-09A data model

HubAdditionalOperationPackage joins one operation to one package and records:
- operation ID, package ID and booking ID;
- package category, positive measured weight and optional positive dimensions as a snapshot;
- attribution timestamp.

Composite unique keys on (id, parcelBookingId) for both the operation and package permit composite foreign keys through the join table. These constraints make it impossible to attach a package from another booking to an operation, even if an API validator is bypassed. The join table's composite primary key prevents duplicate attribution of the same package to one operation.

PostgreSQL rejects UPDATE and DELETE of attribution rows. A correction requires cancellation and a new operation rather than rewriting evidence. The database checks reject blank categories, non-positive weights and non-positive supplied dimensions.

HAT-09A establishes only the attribution schema and database integrity. HAT-09B adds a lifecycle API without calculating or collecting a charge. HAT-09C assesses the immutable package snapshots against exact operational tariffs and persists a separate incremental charge snapshot.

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

## 6. HAT-09B lifecycle contract

The API is mounted under `/api/v1/hub-operations/additional-operations`:

- `POST /` — active hub operator requests `SPECIAL_SORTING` or `REPACKAGING`, supplies an idempotency key, reason and explicit package IDs.
- `GET /?hubPointId=...` — active hub member lists that hub's operations.
- `POST /:operationId/authorize` — a different active hub manager authorizes; the requester cannot approve their own request.
- `POST /:operationId/customer-authorization` — only the booking sender can consent, and the request body must explicitly contain `accepted: true`.
- `POST /:operationId/complete` — active hub operator completes with evidence, only after manager approval, sender consent and current hub custody are revalidated.
- `POST /:operationId/cancel` — booking sender or active hub manager cancels an incomplete operation with an audited reason.

Requests fail closed unless the hub is active, belongs to the delivery leg, has a current `RECEIVED` intake record for that booking/leg/hub, and every selected package has `MEASURED` positive weight. Package category and measured dimensions/weight are snapshotted. A package cannot have another active operation of the same type. Idempotency keys are bound to a canonical request hash. Integration-owned shipments are explicitly blocked because the current integration contract has no customer-level consent mechanism for incremental handling operations.

Completion does not create a charge, amend the accepted quote, post a ledger entry, initiate collection, or create payout/settlement records. Request, approval, consent, completion and cancellation each produce an operational audit event.

## 7. Release boundary

A passing migration-validation or CI run proves schema/test correctness only. It does not prove that the migration has been applied to staging or production. No environment migration or production operation is part of this PR.

## 8. HAT-09C assessment contract

The Admin-only endpoint is `POST /api/v1/hub-operations/additional-operations/:operationId/assess-charge`.

- Assessment is permitted only after the operation is COMPLETED and all three actor/timestamp pairs are present: manager authorization, sender consent and operator completion. Manager approval and sender consent must predate or coincide with completion.
- Exactly one accepted shipment quote in the booking currency must have been accepted strictly before operation completion. The immutable assessment records the accepted quote ID, version, currency, accepted timestamp and original total; it does not fold the additional amount into that quote.
- Tariff applicability is evaluated at the operation's `completedAt` timestamp, not the later administrative assessment time. This prevents a tariff published after the service was performed from being applied retroactively.
- The matching locator is exact: `HUB_HANDLING`, `PARCEL_DELIVERY`, the operation's hub and operation type, package category, booking currency, effective window, weight band and configured dimension ceilings. All route/zone locators must be null.
- Exactly one active availability record and exactly one matching tariff must exist for every attributed package. Missing or overlapping matches fail closed; no alternate hub, scope, currency or manual amount is substituted.
- The assessment and per-package items are immutable records. Each item stores the exact tariff ID/version snapshot, measured package snapshot and separately calculated customer/platform minor-unit amounts.
- Database uniqueness permits only one assessment per operation and one assessment item per operation/package. The assessment transaction uses SERIALIZABLE isolation; uniqueness is the final duplicate-assessment guard.
- The endpoint is restricted to ADMIN. Repeated requests return the existing assessment and do not create another audit or charge snapshot.
- Assessment does not alter `ShipmentQuote`, `ParcelBooking.customerPayableMinor`, payment state or the original accepted price. It creates no payment, ledger, refund, payout, partner payable or settlement record.
- The assessment is a calculated incremental charge snapshot, not yet a customer collection authorization or a collectible receivable. HAT-09D must define disclosure, collection, ledger and reconciliation before any financial activation.

