# Logistic Hub — financial lifecycle topology and source audit

**Status:** Source-derived static audit; findings are candidates for engineering review, not production certification.  
**Baseline:** `main`, inspected 1 December 2026.  
**Scope:** Payment collection, refunds, driver payout records, partner payables/settlement batches, manual operational driver settlements and ledger posting.

## 1. Executive findings

The financial domain is not one state machine. It is a set of independently owned aggregates connected by verified business prerequisites and provider events.

Key findings:

1. Payment collection is implemented in `src/modules/payments`; the active collection route is mounted at `/api/v1/payments`.
2. Refund request/review/reconciliation is implemented in `src/modules/finance`; the active routes are mounted at `/api/v1/finance`.
3. `src/modules/payments/financial.routes.js` is explicitly documented in `src/app.js` as a legacy router and is not mounted. Do not treat its endpoints as live API surface.
4. Refund webhook mutation logic exists in both `payments.repository.js` and `finance.repository.js`. The active Paystack payment webhook uses the payments repository path; the second implementation is a divergence risk and should be retired or delegated to one owner after call-site verification.
5. Driver payout records are created when qualifying driver work completes, but the active finance router exposes no driver payout processing/confirmation endpoint. The old `financial.routes.js` is unmounted. The current finance repository contains a manual `confirmPayout` mutation, but the mounted controller/router do not expose it.
6. Partner payables have a separate, active approval → batch → reconciliation workflow. They are not driver payouts and are not evidence that money has been transferred.
7. `RefundRequest.status` is a plain Prisma `String`, not an enum. Its effective states are enforced in application code, not constrained by the schema.
8. Ledger posting is transaction-scoped in the inspected flows, but `LedgerEntry.journalReference` is indexed rather than unique and there is no journal aggregate enforcing balance at the database level.

No application behavior or production data was changed in this audit.

## 2. Keep financial aggregates distinct

| Aggregate | Prisma model / key field | Owning module | Meaning |
|---|---|---|---|
| Customer collection attempt | `PaymentAttempt.status` | payments | One provider collection attempt against one parcel or ride booking |
| Booking payment recognition | `ParcelBooking.paymentStatus`, `RideBooking.paymentStatus` | payments + booking domain | Whether the booking's collection has been recognized |
| Refund request | `RefundRequest.status` | finance; provider update in payments | Customer/admin refund workflow for captured funds |
| Provider webhook receipt | `ProviderWebhookEvent.processedAt/processingError` | payments | Durable deduplication and processing outcome for provider events |
| Ledger postings | `LedgerEntry` grouped by `journalReference + currency` | payments / finance / settlement modules | Accounting movements; not provider status |
| Driver payout | `DriverPayout.status` | assignment completion + finance repository | Driver amount recorded as due and later manually marked paid |
| Partner payable | `PartnerPayable.status` | custody + partner-settlement | Amount owed to an execution partner |
| Partner settlement batch | `PartnerSettlementBatch.status` | partner-settlement | Grouping of approved partner payables and reconciliation |
| Manual operational driver settlement | `ManualOperationalSettlement.status` | partner-pricing | Admin-recorded settlement from operational customer funds |

Do not infer:
- `PaymentAttempt.SUCCEEDED` ⇒ driver has been paid.
- `DriverPayout.PENDING` ⇒ a transfer has been initiated.
- `PartnerPayable.RECONCILED` ⇒ every related booking is financially closed.
- `RefundRequest.PROCESSED` ⇒ the entire original payment was refunded.
- A balanced journal ⇒ the provider or bank settled the same amount.

## 3. Payment collection graph

### 3.1 Verified prerequisite chain

```text
Accepted booking + immutable payable snapshot
  + valid customer ownership
  + eligible assignment reservation (or approved manual operational quote)
  + active settlement destination where split collection requires one
        |
        v
PaymentAttempt INITIALIZED
        |
        v
Paystack transaction initialization
        |
        v
Signed provider webhook
        |
        +---- charge.failed ------------------------------+
        |                                                 |
        |                                                 v
        |                                      PaymentAttempt FAILED
        |                                      booking paymentStatus FAILED
        |                                      (only mutable states)
        |
        +---- charge.success
                  |
                  v
        Server-side Paystack transaction verification
                  |
                  v
        Reference + amount + currency validation
                  |
                  v
        Booking/payment-state eligibility check
                  |
                  +---- cancelled booking
                  |       PaymentAttempt SUCCEEDED
                  |       booking remains CANCELLED
                  |       create full PENDING_REVIEW refund request
                  |       create high-priority support ticket
                  |
                  +---- unexpected booking state
                  |       no settlement mutation
                  |       mark webhook reconciliation exception
                  |
                  +---- eligible booking
                          |
                          v
                 One database transaction:
                   - PaymentAttempt SUCCEEDED
                   - booking paymentStatus SUCCEEDED
                   - booking status advances
                   - awaiting-payment assignment/leg advances
                   - applicable ledger entries posted once
                   - ProviderWebhookEvent marked processed
                          |
                          v
                 Notification after transaction
```

### 3.2 Observed implementation rules

- `createAttempt` uses a transaction, validates the active assignment reservation, locks the reservation row with `FOR UPDATE`, rechecks expiry/status, and refuses another unresolved `INITIALIZED`/`PENDING` attempt.
- Payment initialization requires an authenticated booking owner, an accepted amount, a valid idempotency key, and an active Paystack settlement destination for assignment-backed split collection.
- The client redirect is not authoritative. The webhook signature is verified against the raw request body, then the server calls Paystack transaction verification before settlement.
- Settlement checks provider reference, exact amount and currency, booking payment state and booking lifecycle state.
- Duplicate provider events are keyed by `(provider, providerEventId)`.
- A late failure does not downgrade `SUCCEEDED`; a fully `REVERSED` attempt is not restored by later success/failure events.
- A verified success after cancellation records the collection but deliberately does not reopen the booking. It creates a full refund request for review; no automatic provider refund is issued by that path.
- A verified success for an unexpected non-cancelled booking state is held for reconciliation.

### 3.3 Payment state evidence

| State / transition | Evidence in current source | Assessment |
|---|---|---|
| Create → `INITIALIZED` | `payments.service.js` initializes attempt with this status | Exact |
| `INITIALIZED/PENDING/ABANDONED/FAILED` → `FAILED` | `payments.repository.js` `markFailed`; booking payment state updated only from mutable states | Exact source path |
| Eligible booking payment → `SUCCEEDED` | `payments.repository.js` `settle`, after provider verification in service | Exact source path |
| Full refund total → `REVERSED` | `payments.repository.js` refund webhook mutation | Exact source path |
| `PENDING` as an attempt state | Used in unresolved-attempt checks and enum; no creation/update site established in this pass | Unresolved writer |
| `ABANDONED` as an attempt state | Enum and mutable failure guard; no writer established in this pass | Unresolved writer |

The `PaymentStatus.REVERSED` value currently represents a fully refunded payment in the observed refund implementation. Do not assume a chargeback/provider reversal workflow is implemented merely because the enum contains `REVERSED`.

## 4. Refund lifecycle graph

### 4.1 Observed state path

```text
PaymentAttempt SUCCEEDED
        |
        v
Customer-owned refund request
  - remaining balance check
  - idempotency key
  - Serializable transaction
        |
        v
PENDING_REVIEW
   |                    |
   | admin rejects      | admin approves
   v                    v
REJECTED             PROCESSING
                        |
                        +---- provider submission rejected
                        |        v
                        |      FAILED
                        |        |
                        |        +---- admin may review/retry after explicit decision
                        |
                        +---- timeout / missing provider identifier
                        |        PROCESSING + reconciliationRequired metadata
                        |        (do not resubmit)
                        |
                        +---- provider confirms processed
                                 v
                              PROCESSED
                                 |
                                 +---- partial total < captured amount
                                 |        PaymentAttempt remains SUCCEEDED
                                 |
                                 +---- cumulative processed total >= captured amount
                                          PaymentAttempt REVERSED
                                          booking paymentStatus REVERSED
```

### 4.2 Source-backed rules

- Customer request checks payment ownership, `PaymentAttempt.SUCCEEDED`, positive amount, and the remaining balance after requests in `PENDING_REVIEW`, `PROCESSING` or `PROCESSED`.
- The request uses Serializable isolation with bounded retry for PostgreSQL serialization conflicts and unique-key replay handling.
- Only `ADMIN` can approve or reject a refund in the active finance service.
- `REFUNDS_ENABLED` is checked before provider submission. A refund request can be reviewed/rejected while provider refund execution remains disabled.
- Approval first moves the request to `PROCESSING` and records reviewer/audit data in a transaction, then calls Paystack.
- An ambiguous network outcome or accepted response without a provider identifier keeps the refund in `PROCESSING` and stores a reconciliation marker. The system explicitly refuses automatic resubmission.
- Reconciliation searches Paystack by transaction and a request-specific merchant-note marker, requires exactly one match, then fetches provider detail.
- Provider `processed` updates the refund to `PROCESSED`; provider `failed` updates it to `FAILED`. The mutation uses conditional allowed-previous-state updates and writes an audit event in the same transaction.
- A fully refunded payment is recognized only when the sum of `PROCESSED` refund amounts for the payment attempt is at least the original captured amount.
- For a cancellation-origin refund rejection, the finance repository may restore the booking from `CANCELLATION_PENDING` to the prior state recorded in the cancellation event.

### 4.3 Schema and implementation divergence

`RefundRequest.status` is a Prisma `String` defaulting to `PENDING_REVIEW`, unlike the other named lifecycle enums. The source currently uses at least:
- `PENDING_REVIEW`
- `REJECTED`
- `PROCESSING`
- `FAILED`
- `PROCESSED`

The schema does not constrain these values. Add a schema enum only after auditing all persisted values and migration compatibility; do not silently coerce existing data.

There are two implementations of provider refund status updates:
- `payments.repository.js:updateRefundFromWebhook` updates the refund, audits it, performs full-refund recognition, updates booking payment state and posts applicable refund ledger entries.
- `finance.repository.js:updateRefundFromWebhook` updates/audits refund status but does not perform the same payment reversal and ledger work.

The active Paystack webhook is mounted through `payments.routes.js` and calls the payments repository. The finance service's second webhook handler is not exposed by the active `finance.routes.js`. This duplicate ownership is a drift risk. Establish one canonical refund transition service and make webhook and reconciliation paths delegate to it.

## 5. Driver payout lifecycle

### 5.1 Observed path

```text
Driver assignment completed with verified delivery
        |
        +---- KYC tier FULL
        +---- payoutReviewRequired = false
        +---- no payout eligibility exception
        |
        v
DriverPayout upsert
  idempotencyKey = completion-<assignmentId>
  status = PENDING
        |
        v
[NO ACTIVE PROVIDER TRANSFER / DRIVER PAYOUT ROUTE VERIFIED]
        |
        v
Finance repository exposes confirmPayout()
  status = PAID + providerReference + processedAt
  audit event recorded
```

The same completion-derived upsert key appears in:
- `assignments.repository.js` when a driver completes delivery verification.
- `custody.service.js` when a driver completes delivery into a hub.

The shared unique idempotency key prevents duplicate records for the same assignment across those paths. These are different completion contexts, and both must retain consistent eligibility checks.

### 5.2 Important gaps

- `PayoutStatus` includes `PENDING`, `ELIGIBLE`, `PROCESSING`, `PAID`, `FAILED` and `REVERSED`; this audit confirmed creation as `PENDING` and a manual repository mutation to `PAID`. Writers for the intermediate/failure/reversal states were not found in the inspected active path.
- `confirmPayout` marks any non-`PAID` payout as `PAID`; it does not enforce a permitted prior-state set or conditional compare-and-set in the inspected repository implementation.
- The method records a provider reference supplied by the caller but the method itself does not verify a Paystack transfer or other provider payout.
- The mounted `finance.routes.js` does not expose payout processing/confirmation. The legacy `payments/financial.routes.js` contains payout endpoints but is explicitly unmounted.
- The active `platform-driver-payout` module manages versioned compensation rules, not the transfer lifecycle for `DriverPayout` records.

This is an incomplete operational payout workflow, not evidence that drivers are being paid automatically. Keep the record-creation path and provider payout execution as separate nodes until the actual transfer mechanism is implemented and verified.

## 6. Partner payable and settlement lifecycle

### 6.1 Partner payable

```text
Partner delivery assignment reaches COMPLETED
        |
        v
PartnerPayable upsert (unique per partnerDeliveryAssignment)
  status = PENDING_APPROVAL
        |
        v
Admin approval (conditional update)
        |
        v
APPROVED
   |                      |
   | adjustment           | batch creation
   v                      v
INCREASE / DECREASE /   IN_BATCH
REVERSAL (two-person)      |
                           v
                 Settlement batch approved
                           |
                           v
                 Bank/provider reconciliation
                    |                 |
                    v                 v
                RECONCILED         DISPUTED
```

Source evidence:
- Partner custody completion creates the payable from the assignment's agreed transport charge, agreement, partner and delivery leg.
- `approvePayable` changes only `PENDING_APPROVAL` to `APPROVED` with a conditional update and audit event.
- Adjustments are idempotent. A different administrator must approve an adjustment; full reversal voids the payable. Payables already batched or reconciled cannot be adjusted.
- Batch creation is idempotent, takes only approved/unbatched positive payables in one currency and atomically claims them as `IN_BATCH`.
- Batch approval permits only `DRAFT` → `APPROVED`.
- Reconciliation requires exact amount and external reference for `MATCHED`; variance/dispute keeps the batch in `RECONCILIATION_REQUIRED` and marks its payables `DISPUTED`.
- A matched operational partner batch also posts a ledger movement from operational customer funds to partner settlement clearing, guarded by a balance sufficiency check and a journal-reference existence check.

### 6.2 Settlement batch

| Aggregate | Observed transitions | Notes |
|---|---|---|
| `PartnerPayable` | `PENDING_APPROVAL → APPROVED → IN_BATCH → RECONCILED` | Exception path: `IN_BATCH → DISPUTED → RECONCILED` after a later matched reconciliation |
| `PartnerPayable` adjustments | Pending approval/approved amount adjustment; full reversal → `VOIDED` | Separate adjustment record, two-person approval |
| `PartnerSettlementBatch` | `DRAFT → APPROVED → RECONCILED` | Variance/dispute: `APPROVED → RECONCILIATION_REQUIRED`; later reconciliation can resolve |
| `PartnerSettlementBatch` | `VOIDED` exists in enum | No transition writer established in this service pass |

A matched bank reconciliation is the evidence for the partner settlement outcome. It is not equivalent to driver payout or customer payment recognition.

## 7. Manual operational driver settlement

This is a separate path for platform-managed driver legs under admin-approved operational trips.

Observed prerequisites:
- Delivery leg metadata identifies `ADMIN_OPERATIONAL_TRIP` and `PLATFORM_MANAGED_DRIVER`.
- Parent parcel booking payment state is `SUCCEEDED`.
- Delivery leg must be `COMPLETED`.
- Settlement must be `PENDING`.
- Payment reference must not already belong to another settlement.
- Operational customer-funds ledger liability must cover the settlement amount.

The settlement service uses a Serializable transaction with bounded `P2034` retries, locks the shared funds ledger account, claims `PENDING → PAID` with a conditional update, posts a balanced clearing journal once, and writes operational audit plus booking events.

`ManualOperationalSettlementStatus.CANCELLED` exists in the enum, but a cancellation writer was not established in the inspected service. The creation path for the settlement record also needs a complete source trace. Keep this workflow distinct from `DriverPayout`.

## 8. Ledger and reconciliation topology

### 8.1 Journal families observed

| Journal reference | Trigger | Observed posting scope |
|---|---|---|
| `PAYMENT:<providerReference>` | Verified successful collection | Platform allocation or operational-trip funds/revenue allocation |
| `REFUND:<providerReference>` | Provider-confirmed processed refund | Operational-trip customer funds/revenue reversal or platform allocation reversal |
| `PARTNER-OPERATIONAL-SETTLEMENT:<batchId>` | Matched partner batch reconciliation | Operational customer funds → partner settlement clearing |
| `MANUAL-OPERATIONAL-DRIVER-SETTLEMENT:<settlementId>` | Admin-recorded manual driver settlement | Operational customer funds → manual driver settlement clearing |

### 8.2 Ledger controls and gaps

- Payment/refund/partner/manual settlement journal writes are made inside their respective database transactions.
- Journal idempotency is implemented in source by checking for an existing `journalReference` before `createMany`; `LedgerEntry.journalReference` itself is not unique in Prisma.
- The finance reconciliation endpoint groups entries by journal reference and currency and reports debit/credit imbalance.
- It separately reports successful payment attempts with no ledger entries, pending/failed driver payouts, refund requests needing attention and provider webhook exceptions.
- There is no separate immutable Journal model and no database constraint that guarantees aggregate debits equal credits.
- The reconciliation query does not, by itself, prove the journal matches the provider's captured amount, the configured split, bank settlement or an earned payable.
- A journal-reference existence check plus a transaction is weaker than a database-enforced unique posting key under all concurrent writers. Before broad enforcement, verify the exact uniqueness/migration strategy and any existing duplicate references.

## 9. Active route ownership

| Active mount | Router | Capabilities |
|---|---|---|
| `/api/v1/payments` | `payments.routes.js` | Payment initialization and Paystack webhook |
| `/api/v1/finance` | `finance.routes.js` | Customer refund request; admin review, refund reconciliation and finance reconciliation |
| `/api/v1` | `partner-settlement.routes.js` | Partner payable review, adjustment, settlement batch and reconciliation |
| `/api/v1/admin/platform-operational-pricing` | `platform-driver-payout.routes.js` | Versioned platform driver compensation rules; not driver transfer execution |

`src/app.js` explicitly comments that legacy `financialRouter` is intentionally not mounted. Its old refund/payout URLs must not be treated as supported API endpoints.

## 10. Candidate prerequisite DAG (topological order)

This DAG describes workflow prerequisites, not all lifecycle transitions. Refunds and reconciliation are branches and must not be forced into the linear collection path.

| Rank | Prerequisite node | Requires | Enables |
|---:|---|---|---|
| 0 | Booking commercial commitment | Accepted booking and immutable payable snapshot | Collection amount/currency |
| 1 | Assignment/collection eligibility | Valid assignment reservation or explicit manual operational quote; approved collection mode | Payment attempt creation |
| 2 | Payment attempt initialization | Owner, amount, currency, idempotency key, provider configuration | Provider checkout |
| 3 | Provider payment verification | Valid signed webhook, provider verify response, reference/amount/currency match | Authoritative collection result |
| 4 | Booking payment recognition | Attempt not reversed; booking in settleable state or explicit late-cancellation exception | Assignment/leg progression and applicable ledger allocation |
| 5 | Fulfilment completion evidence | Verified driver/partner work and custody completion | Driver payout record or partner payable |
| 6 | Payable approval | Authorized independent reviewer and validated payable/adjustments | Partner settlement batch eligibility |
| 7 | Settlement batch creation/approval | Approved unbatched payables, one currency, idempotent batch | External settlement/reconciliation evidence |
| 8 | Settlement reconciliation | Actual amount, external reference/evidence and approved batch | Partner payable reconciliation and operational ledger movement |
| 9 | Driver payout execution | Verified payout eligibility, provider transfer initiation and provider-confirmed result | Driver payout PAID state (not yet implemented as an active route in this audit) |

Separate branch:
- Captured payment → refund request → admin approval → provider submission → provider-confirmed refund → partial/full payment reversal.
- Provider webhook exception → finance review/reconciliation; never silently reapply an event that conflicts with a terminal financial state.

## 11. Required follow-up before enforcement

1. Trace all `DriverPayout` writers and establish whether `PENDING` is a payable, a transfer request or merely a completion marker. Design the missing provider transfer lifecycle and active route only after the business/provider settlement model is confirmed.
2. Consolidate refund webhook state mutation so payment webhook and finance reconciliation share one canonical transition function.
3. Review the use of `REVERSED`: distinguish full refund from chargeback/reversal if both concepts are required.
4. Audit partial refunds against split settlement allocations and ledger treatment. Verify whether driver/subaccount allocations require provider-side reversal or separate accounting entries; do not assume a platform-only ledger posting represents the full customer refund.
5. Trace creation and cancellation of `ManualOperationalSettlement`; confirm whether `CANCELLED` is reachable and which role can trigger it.
6. Add an explicit journal posting abstraction and a safe uniqueness strategy for journal references/source keys after checking existing production duplicates.
7. Extend finance reconciliation to compare expected source amount/allocation with journal totals and provider/bank evidence, not only debit/credit equality.
8. Add PostgreSQL concurrency tests for concurrent payment settlement, refund balance reservation, duplicate refund webhooks, payout confirmation and competing partner batch creation/reconciliation.
9. Add source-backed transition artifacts for all financial states, with source lines, tests, aggregate owner, transaction boundary, authorization predicate and event/worker effects.

## 12. Verification boundary

This is a read-only repository audit. It does not inspect production payment records, provider dashboard data, bank statements, live Paystack account eligibility, feature-flag values, current payout balances or settlement completion. Static source evidence is not proof that production configuration or provider behavior matches the code.

No topological prerequisite should be enforced in application code or CI until its owner, source path, concurrency semantics and adversarial tests have been reviewed.


## 13. Deep-trace addendum — 1 December 2026

This addendum records a second, narrower source trace of payout writers, refund webhook ownership and ledger posting sources. It remains a static repository audit.

### 13.1 DriverPayout: record creation is not transfer execution

Two completion paths upsert a `DriverPayout` using the same idempotency key, `completion-<assignmentId>`:

- `src/modules/assignments/assignments.repository.js`: verified driver delivery completion; only when driver KYC is FULL and payout review/eligibility exceptions are absent.
- `src/modules/custody/custody.service.js`: destination custody confirmation; skipped when `payoutReviewRequired` is true.

Both create a `PENDING` row with the agreed fare, `provider: PAYSTACK`, and no provider transfer reference. The shared unique idempotency key prevents duplicate rows if both completion paths converge on the same assignment.

The Prisma model has transfer-oriented fields (`providerReference`, `failureReason`, `providerPayload`, `requestedAt`, `processedAt`) and a relation to ledger entries. However, the inspected active path does not initiate a Paystack transfer, does not advance through `ELIGIBLE` or `PROCESSING`, and does not post a payout journal. The finance repository's `confirmPayout` method simply changes a row to `PAID`, stores an externally supplied reference and timestamp, and writes an audit event; it does not verify that reference with Paystack. It is not exposed by the mounted finance controller/router. The legacy financial router remains unmounted.

**Conclusion:** the current `DriverPayout` is an earned/expected payout record, not proof of a transfer request or a completed transfer. Do not expose or use `confirmPayout` as a provider-settlement action. A future transfer workflow needs explicit eligibility, destination/account validation, provider transfer initiation, idempotent provider reference, verified provider result/webhook or reconciliation, failure/retry policy, and a ledger treatment. The business rule must also decide whether the driver allocation is paid directly by Paystack split settlement or paid later by Logistic Hub; those are materially different cash-flow models.

### 13.2 Refund webhook: one active owner, one orphan duplicate implementation

The mounted webhook route is `POST /api/v1/payments/webhook/paystack`. Its active call chain is:

`payments.controller.webhook → payments.service.handleWebhook → payments.repository.updateRefundFromWebhook`.

The finance admin reconciliation path also calls the payments repository implementation after it retrieves the provider refund state. This implementation:
- claims only allowed prior states (`PROCESSING`, or `FAILED` for a processed result);
- writes the refund status and provider response;
- writes the provider-confirmation audit event;
- on a fully refunded payment, updates PaymentAttempt and the linked booking to `REVERSED` and emits cancellation completion where applicable;
- posts the refund journal for the supported platform or admin-operational allocation path.

A second method with the same name exists in `finance.repository.js`. It updates refund status and audit data but does not perform the full-refund PaymentAttempt/booking transitions or ledger posting. `finance.service.js` also contains a `processRefundWebhook` wrapper around that second method, but the mounted finance controller and router do not expose it. It is not the active Paystack webhook owner in the inspected application wiring.

**Conclusion:** keep the payments repository transition as the canonical active refund mutation owner. Remove or delegate the finance duplicate only after a complete reference/test search; do not route provider events through the reduced implementation. The finance service's unused webhook wrapper should be removed or explicitly repurposed, not left as a second apparent owner.

### 13.3 Ledger posting source matrix

| Posting family | Source event / condition | Journal key | Accounting scope and boundary |
|---|---|---|---|
| Payment collection | Server-verified Paystack `charge.success` | `PAYMENT:<transactionReference>` | Admin-operational trip: captured amount split between operational customer-funds liability and platform operational revenue. Other payment types: platform allocation only is posted to clearing/revenue; the driver's Paystack subaccount allocation is not represented as a matching driver payable journal in this path. |
| Refund | Paystack-confirmed processed refund | `REFUND:<providerRefundReference>` | Admin-operational: debits operational revenue/funds according to remaining balances and credits Paystack clearing. Other payment types: platform allocation refund only. This is not evidence that the driver's subaccount share was reversed by the provider. |
| Partner operational settlement | Admin records a MATCHED batch reconciliation with exact amount and external reference | `PARTNER-OPERATIONAL-SETTLEMENT:<batchId>` | Posts only the subset of partner payables tagged `ADMIN_OPERATIONAL_TRIP`, debiting operational customer funds and crediting partner settlement clearing. The external bank/transfer evidence is supplied to the reconciliation action; the code does not itself initiate the transfer. |
| Manual operational driver settlement | Admin records settlement for a completed platform-managed leg | `MANUAL-OPERATIONAL-DRIVER-SETTLEMENT:<settlementId>` | Checks available operational customer funds, claims `PENDING → PAID`, and posts funds liability to manual driver settlement clearing. The service describes this as an admin-recorded payout; no provider transfer is initiated or independently verified in this service. |

The `DriverPayout` model has a `LedgerEntry` relation, but the two observed creation paths do not create a payout ledger posting. The inspected finance `confirmPayout` method also does not post one. Do not infer that a payout row is represented in the general ledger.

### 13.4 Consequences for reconciliation and control design

1. The payment reconciliation's "successful payment without ledger" check only detects attempts with zero linked ledger entries. It does not validate that the journal amount equals the platform allocation, operational allocation, or full captured amount.
2. Normal split payments can have a driver subaccount allocation outside the platform-side journal. The system must reconcile provider split/subaccount settlement independently; a balanced platform-fee journal is not a complete accounting of the gross customer payment.
3. A refund can be fully processed at Paystack while the platform journal represents only the platform share for non-operational payments. Confirm provider-side split reversal behavior and the corresponding driver payable/receivable treatment before claiming that the full refund is financially reconciled.
4. Partner batch reconciliation is evidence-driven/manual. `RECONCILED` means an administrator recorded a matched external amount/reference, not that this application executed a transfer.
5. Manual driver settlement is also an administrator-recorded payment assertion. Its reference is unique locally, but the service does not verify it with a bank or provider.
6. The current journal-reference pre-check remains vulnerable to concurrent duplicate posting unless a database-enforced posting key or equivalent serialization invariant is added after production duplicate analysis.

### 13.5 Revised ownership decisions

- **Payment collection and refund posting:** `payments.repository.js` owns provider webhook mutation and the payment/refund ledger writes.
- **Refund request/review/provider submission:** `finance.repository.js` and `finance.service.js` own the administrative refund-request workflow, but must delegate final provider-result mutation to the canonical payments transition.
- **Driver compensation rules:** `platform-operational-pricing` owns tariff/rule configuration; it does not own payout transfer execution.
- **Driver payout records:** completion paths create the pending obligation record; a dedicated payout execution owner is not yet established.
- **Partner settlement:** `partner-settlement` owns payable approval, batch assembly and evidence-based reconciliation; it does not initiate partner transfers.
- **Manual operational driver settlement:** `manual-operational-settlements` owns admin-recorded settlement against operational funds; it is not a provider payout integration.

No application code or database data was changed for this addendum.


### 13.6 Payout eligibility is inconsistent across completion paths

The two `DriverPayout` writers do not enforce the same eligibility predicate:

- Assignment repository completion checks `driverProfile.kycTier === "FULL"`, `!payoutReviewRequired`, and `!payoutEligibilityException`.
- Custody destination completion checks only `!assignment.payoutReviewRequired`. The inspected assignment lookup does not load/check the driver's KYC tier or the assignment's payout eligibility exception before the upsert.

The custody path can therefore create a `PENDING` payout record under a weaker predicate than the assignment repository path. The existing custody service test file has a payout-upsert fixture, but the inspected test references do not establish adversarial coverage for downgraded/non-FULL KYC or payout eligibility exceptions at this custody boundary.

**Required correction before payout execution:** define one shared payout-eligibility policy and invoke it from both completion paths (or move payout-record creation behind one canonical completion service). Add tests proving that non-FULL KYC, `payoutReviewRequired`, and each payout eligibility exception prevent payout creation regardless of which completion path is taken. Also test the inverse: eligible assignments create exactly one pending obligation under concurrent/replayed completion paths.

This is a source-level policy inconsistency, not evidence that a specific production driver was incorrectly paid. Production records were not inspected.


### 13.7 Driver subaccount split versus completion-linked DriverPayout

Payment initialization provides an active driver's Paystack settlement subaccount as `subaccount` and sends the platform fee as `transaction_charge` for assignment-backed bookings. The payment attempt snapshot records the driver's agreed fare allocation and the platform allocation. This is a collection-time split configuration, before delivery completion.

The completion paths later create a `DriverPayout` row for the same agreed fare. The inspected provider collection path does not create that row as part of the Paystack split, and the completion path does not query a provider transfer result before creating it. The code therefore leaves the semantic meaning of the row unresolved:

- it may be a completion/compensation tracking record for a driver share already routed to a Paystack subaccount at collection;
- it may be intended as a separate post-completion payable;
- it may apply only to a subset of pricing/execution modes, but the current writer does not explicitly distinguish those modes.

Do not build a new transfer worker against every `PENDING` DriverPayout row until this ambiguity is resolved. If the driver share has already been routed through Paystack split settlement, a second transfer would create a double-payment risk. Conversely, a collection-time subaccount allocation is not proof that the subaccount has been settled to the driver's bank account; provider settlement reporting is still needed.

**Required design decision:** define the contractual payee and cash-flow for each pricing/execution mode (standard driver subaccount split, platform route pricing, rides, and admin operational trips). Then decide whether `DriverPayout` is a settlement-evidence record, an earned payable, or a transfer instruction. Encode that distinction in the model and state machine rather than inferring it from `provider: PAYSTACK` or `status: PENDING`.
