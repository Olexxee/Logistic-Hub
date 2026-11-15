# HAT-09 — Package-attributed additional hub operations

**Status:** HAT-09A through HAT-09D are merged. HAT-10A separately defines hub partner earnings and platform commission. No additional-handling charge collection or financial posting is enabled.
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
7. Ordinary intake, inspection, normal storage, custody handover and release are not additional-operation charges to the sender and cannot enter this HAT-09 flow. HAT-10A separately defines partner earning entitlements for receiving and custody/storage; a partner entitlement does not make the same event an additional customer charge. Only the explicitly catalogued SPECIAL_SORTING and REPACKAGING operations can enter this additional-operation flow.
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
- Ordinary intake/custody is not an HAT-09 additional-operation charge; partner compensation for receiving/custody is defined separately by HAT-10A.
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



## 9. HAT-09D financial-boundary audit (source review)

### 9.1 Existing financial primitives

The current implementation provides:
- `PaymentAttempt`, linked only to a parcel or ride booking, with provider reference, idempotency key, amount/currency and split-allocation snapshot.
- `RefundRequest`, linked to an original payment attempt and optionally its parcel/ride booking. Refund processing and ledger reversal are scoped to that original payment.
- `LedgerAccount` and `LedgerEntry`, with entries grouped by `journalReference`. There is no dedicated journal-parent model or database-level aggregate debit/credit constraint in the current Prisma schema.
- `DriverPayout`, linked to a driver and optionally a parcel/ride booking.
- `PartnerPayable` and partner settlement batches, whose payable identity is tied to a partner delivery assignment.
- HAT-09C assessment parent/items, which are immutable assessment snapshots and have no payment, refund, ledger, payable or settlement relation.

These are useful primitives but none is a safe direct collection lifecycle for an additional-operation assessment. The ordinary payment initializer derives its amount from the booking's current customer payable and creates booking-linked payment attempts. Reusing it would either omit the additional amount or require mutating the original accepted booking price, which is prohibited by the HAT-09 contract.

### 9.2 Confirmed blockers

1. **No assessment-specific collection identity.** A payment attempt cannot currently identify the assessment as its payable source.
2. **No assessment-specific refund identity.** A refund request is bounded to an existing booking payment attempt; a separate additional-operation collection would need its own refundable balance and provider reference.
3. **No hub beneficiary/payable contract.** The schema does not define whether the hub, partner owner, platform or another party receives the operational service proceeds. `platformChargeMinor` must not be interpreted as a hub payable.
4. **No accounting recognition decision.** Customer collection, platform revenue recognition, operational service cost and any hub liability are distinct facts. The existing schema does not settle their recognition timing or account mapping for HAT-09.
5. **Integration consent is absent.** HAT-09B blocks integration-owned shipments because the current integration contract has no customer-level consent flow for this incremental service. An integration client’s technical request must not be treated as buyer authorization.
6. **Ledger integrity is application-level.** A `journalReference` groups rows, but a dedicated immutable journal aggregate with database-enforced balancing is not present in the current model.
7. **Provider settlement semantics remain unapproved.** Paystack split settlement, transfers, reversals, fees and refund behavior depend on the merchant account's confirmed product eligibility and terms. No escrow or guaranteed hub settlement can be inferred.

### 9.3 Required target contract before implementation

The following is the proposed separation of concerns, not authorization to create live financial records:

- Preserve the HAT-09C assessment as the immutable source calculation.
- Add an explicit customer-facing disclosure/acceptance record tied to the assessment, recording the exact amount, currency, breakdown/version, actor, timestamp and accepted terms. Consent must be attributable to the booking sender; an integration shipment requires a separately defined buyer-consent delegation contract.
- Create a separate collection aggregate tied to the assessment and accepted disclosure. It must own its own idempotency key, provider reference, expected amount/currency, lifecycle state and provider verification evidence. It must never change the original `ShipmentQuote`, `ParcelBooking.customerPayableMinor` or base `PaymentAttempt`.
- Model refunds against that collection aggregate and enforce cumulative successful/pending refund reservations so concurrent refund requests cannot exceed the collected amount. Provider webhook replay and out-of-order events must be idempotent.
- Post immutable, balanced ledger journals only after authoritative provider confirmation. Distinguish gross additional customer collection, provider clearing/fees, platform revenue, and any separately approved hub liability. Do not credit driver payable or create a driver payout for hub handling.
- If the hub is entitled to proceeds, add a separately governed hub payable/settlement model only after the legal entity, beneficiary, rate/amount basis, tax treatment, approval, payout rail and reconciliation evidence are defined. Do not reuse `PartnerPayable` because it is tied to a partner delivery assignment.
- Reconcile provider transactions, refunds and settlement reports against the assessment collection and ledger journals. Unknown provider outcomes remain pending/reconciliation-required; retries must not create a second charge.

### 9.4 Explicit non-goals and release gates

HAT-09D audit does not:
- enable `PAYMENTS_ENABLED` or `REFUNDS_ENABLED`;
- call Paystack or create payment/refund/ledger/payout records;
- amend an accepted shipment quote or booking payable;
- create hub/partner/driver payables;
- authorize a production or staging migration;
- assert that Paystack supports a particular split, delayed-settlement or transfer arrangement for this merchant.

Before collection implementation can be approved, the product owner and accounting/legal reviewers must decide:
1. Is the assessed amount payable directly by the sender after service completion, and what exact disclosure and dispute window apply?
2. Who is the merchant of record and who bears provider fees, refunds, chargebacks and tax obligations?
3. Is any portion owed to the hub/partner? If yes, identify the legal beneficiary and the contractual basis and timing of that payable.
4. Does the platform retain the full assessed amount, or do `customerChargeMinor` and `platformChargeMinor` represent distinct allocations? Their meaning must be explicit and reconciled against `totalCustomerChargeMinor`.
5. What is the buyer-consent and payment-collection contract for integration-owned shipments?
6. Which Paystack product and settlement behavior are confirmed for this merchant account?

Until those decisions are recorded and tested, the safe behavior remains: assessment is visible for operational review only and is not collectible.
