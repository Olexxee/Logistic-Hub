# Booking-to-delivery lifecycle — source-backed audit

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Audited main baseline:** `2941402797ac1089774a0a38584a554fa862d6d8`  
**Method:** Read-only source trace of service/repository transaction code, persisted status writes, booking events, custody operations and tests. This document supersedes token-co-occurrence as the evidence standard for the traced paths.

## 1. Scope and interpretation

This audit traces the customer parcel path from draft creation through driver/partner execution, custody handoff, delivery completion and payout/payable creation. It treats these as distinct aggregates:

- `ParcelBooking`: customer-facing shipment state and payment state.
- `DeliveryLeg`: one executable segment in a multi-leg route.
- `DriverAssignment`: a driver and vehicle's execution of one leg.
- `PartnerDeliveryAssignment`: a transport partner's execution of one leg.
- `PaymentAttempt`: provider payment state.
- `CustodyHandover`: transfer of physical possession between parties.
- `DriverPayout` / `PartnerPayable`: payable records created after eligible completion.

A state change on one aggregate must not be interpreted as a state change on every other aggregate. In particular, a completed leg does not necessarily mean the whole booking is completed.

## 2. Source-backed transition trace

| Stage | Aggregate transition | Source implementation | Transaction / guard evidence | Event evidence |
|---|---|---|---|---|
| Draft creation | ParcelBooking absent → `DRAFT`; payment `INITIALIZED` | `parcel-bookings.service.js:createDraft` (259–393); `parcel-bookings.repository.js:createWithEvent` (70–92) | Repository creates the booking and packages in one Serializable transaction. The service's prepare callback re-resolves administrative locations, service zones and applicable pricing using the transaction-scoped client. | `PARCEL_BOOKING_CREATED`, null → `DRAFT`, in the same transaction. |
| Request local driver matching | Booking `DRAFT` → `MATCHING`; driver offers `OFFERED` | `dispatch.service.js:requestParcelMatching` (50–191) | Transaction checks sender ownership, draft state, route quote requirements, active zones, driver eligibility, location freshness and pickup radius. Booking update is compare-and-set on `status: DRAFT`; zero updated rows fails the transaction. | `PARCEL_MATCHING_REQUESTED`, `DRAFT` → `MATCHING`. |
| Accept negotiated local fare | Booking `MATCHING` → `AWAITING_PAYMENT`; leg and assignment created as `AWAITING_PAYMENT` | `dispatch.service.js:acceptParcelFare` (378–574) | Transaction validates ownership, idempotency payload hash, offer state/expiry, driver capability, vehicle, zones and fresh location. Driver availability is reserved with a conditional update; offer and booking use conditional updates; losing offers are withdrawn; leg, assignment and booking event are created atomically. | `DRIVER_FARE_ACCEPTED`, `MATCHING` → `AWAITING_PAYMENT`. |
| Accept route-aware fixed payout | Leg `READY_FOR_ASSIGNMENT` → `ASSIGNED` or `AWAITING_PAYMENT`; assignment `ACCEPTED` or `AWAITING_PAYMENT` | `delivery-leg-dispatch.service.js:acceptFixedPayout` (389–710) | Locks driver and leg, re-reads booking and leg, revalidates offer, pricing snapshot, driver/vehicle and route zones. Uses conditional updates for driver availability, offer and leg; creates assignment and source event in the same transaction. Customer payment flow is distinct from already-paid integration/HAT flow. | `PLATFORM_FIXED_PAYOUT_DRIVER_RESERVED`, `PLATFORM_FIXED_PAYOUT_DRIVER_ACCEPTED` or `HAT_LOCAL_DRIVER_ASSIGNED`. |
| Accept negotiated fare on a delivery leg | Leg `READY_FOR_ASSIGNMENT` → `AWAITING_PAYMENT`; assignment `AWAITING_PAYMENT` | `delivery-leg-dispatch.service.js:acceptFare` (725–888) | Conditional offer and leg updates; assignment and event created in one transaction. The response explicitly reports `paymentRequired: true` and `paymentEnabled: false`. | `DELIVERY_LEG_FARE_ACCEPTED`. |
| Confirm customer payment | PaymentAttempt → `SUCCEEDED`; payment status → `SUCCEEDED`; booking → `DRIVER_ASSIGNED` or `AWAITING_PARTNER_ASSIGNMENT`; local assignment → `ACCEPTED`; local leg → `ASSIGNED` | `payments.repository.js:settle` (182–212) | Provider event idempotency, provider reference, amount and currency are checked in one DB transaction. Booking, assignment, leg, ledger entries and webhook processed marker are written transactionally. Operational trips with partner legs remain `AWAITING_PARTNER_ASSIGNMENT`. | `PAYMENT_CONFIRMED` and provider webhook processed marker. |
| Driver arrival / trip progression | Assignment `ACCEPTED` → `ARRIVED_AT_PICKUP` → `IN_PROGRESS` → `ARRIVED_AT_DESTINATION` | `assignments.service.js:markArrived/startTrip/markDestination` (412–414); `assignments.repository.js:transition` (355–385) | Driver ownership, safety hold and allowed-transition checks. Parcel pickup arrival re-runs execution eligibility. Assignment uses conditional update on the previously read status; leg and booking updates share the Serializable transaction. | `ASSIGNMENT_STATUS_CHANGED` with assignment from/to statuses. |
| Driver pickup verification | Assignment `ARRIVED_AT_PICKUP` → `PICKUP_CONFIRMED`; leg → `IN_TRANSIT`; booking → `PICKED_UP` | `assignments.repository.js:verifyCode` (387–~480) | Active, unexpired, unconsumed token; maximum failed-attempt guard; token consumption is conditional on ACTIVE/expiry/attempt count. Assignment, leg, booking and event writes are in the same Serializable transaction. HAT hub-boundary actions are rejected from code verification and must use custody handover. | `PICKUP_VERIFIED`. |
| Driver destination verification | Assignment → `COMPLETED`; current leg → `COMPLETED`; booking → `COMPLETED` if final leg, otherwise `IN_TRANSIT` | `assignments.repository.js:verifyCode` (387–~480) | Delivery token is consumed once. The next leg is found by ascending sequence. A normal planned next leg is conditionally activated to `READY_FOR_ASSIGNMENT`; HAT next legs remain planned pending operational review. Payout is withheld when an eligibility exception requires review. | `COMPLETION_VERIFIED`; eligibility exception gets a separate `IN_CUSTODY_ELIGIBILITY_EXCEPTION_COMPLETED` event. |
| Partner leg assignment | Leg `READY_FOR_ASSIGNMENT` → `ASSIGNED`; partner assignment created `ASSIGNED` | `partner-execution.service.js:assignLeg` (189–330) | Serializable transaction checks idempotency, leg type/readiness/payment, partner membership, active verified partner, agreement validity and absence of another active assignment. Leg claim is conditional. Integration booking may move `AWAITING_PARTNER_ASSIGNMENT` → `DRIVER_ASSIGNED`. | `INTEGRATION_PARTNER_ASSIGNMENT_CREATED` when the integration booking state changes; operational audit always records assignment. |
| Partner acceptance and start | Partner assignment `ASSIGNED` → `ACCEPTED` → `IN_TRANSIT`; leg `ASSIGNED` → `IN_TRANSIT` | `partner-execution.service.js:acceptAssignment/startAssignment` (352–455) | Membership and partner operational status checked; conditional status updates; start fails atomically if the leg cannot transition. Integration booking can move `DRIVER_ASSIGNED` → `IN_TRANSIT`. | `OPERATIONAL_TRIP_PARTNER_LEGS_ACCEPTED` or `INTEGRATION_PARTNER_LEG_STARTED` where applicable; operational audit records each partner action. |
| Hub custody transfer | Pending handover → confirmed/rejected/expired; driver pickup or destination state and leg state are updated on matching handover direction | `custody.service.js:createHandover` (350–433); `confirmHandover` (434 onward; driver/hub branches 668–765) | Handover and delivery-leg rows are locked; parties and actor membership are revalidated; self-confirmation is rejected; expired and pending handovers are handled explicitly. Driver→hub completion uses conditional assignment and leg updates. Hub→driver release conditionally confirms pickup. | `HUB_PICKUP_CUSTODY_CONFIRMED`, `HUB_DESTINATION_CUSTODY_CONFIRMED`; audit event and integration projection are written in the transaction. |
| Partner custody completion | Partner assignment `IN_TRANSIT` → `COMPLETED`; leg `IN_TRANSIT` → `COMPLETED`; booking → `IN_TRANSIT` or `COMPLETED` | `custody.service.js:confirmHandover` (780–854) | Partner assignment and leg use conditional updates. Partner payable is upserted by partner assignment. Next planned leg is conditionally activated. Booking completes only for verified recipient delivery on the final leg. | `PARTNER_HUB_CUSTODY_CONFIRMED` or `PARTNER_RECIPIENT_CUSTODY_CONFIRMED`; operational payable/audit evidence is persisted. |
| Driver payout creation | Eligible completed assignment → `DriverPayout(PENDING)` | `assignments.repository.js:verifyCode` (delivery completion branch); `custody.service.js:confirmHandover` (driver→hub completion branch 698–765) | Idempotency key is derived from assignment ID. Payout is not auto-created when `payoutReviewRequired` or an in-custody eligibility exception applies. | Payout row and completion event are written transactionally. |
| Partner payable creation | Completed partner assignment → `PartnerPayable` | `custody.service.js:confirmHandover` (780–854) | Upsert keyed by partner delivery assignment; amount/currency copied from agreed assignment charge. | Partner custody completion event and payable creation share transaction. |

## 3. Material findings and limits

### 3.1 Three different execution paths must stay distinct

1. **Legacy local negotiated fare:** booking-level matching and fare acceptance create one direct leg and one driver assignment.
2. **Route-aware fixed/negotiated leg execution:** each leg is independently offered, accepted and assigned; payment gating depends on customer/integration/HAT context.
3. **Contracted partner execution:** partner assignment is a separate aggregate from driver assignment. Partner custody completion can activate the next leg or complete the booking.

Do not force these into one simplistic booking status machine. The booking, leg, driver assignment and partner assignment each have their own transitions.

### 3.2 Payment-enabled state is not established by code presence

The route-aware negotiated delivery-leg fare path explicitly returns `paymentRequired: true` and `paymentEnabled: false`. The Paystack settlement implementation exists in the repository, but code presence alone does not prove that the feature gate, provider configuration or live webhook path is enabled. This path must be tested end-to-end in the target deployment before being represented as operationally payable.

The payment lifecycle has since received two source-backed hardening changes:
- PR #413 makes `REVERSED` terminal across both late `charge.failed` and late verified `charge.success` events. Contradictory post-reversal webhooks are marked for finance reconciliation and audited.
- PR #414 handles a verified charge success arriving after customer cancellation. The captured payment is recorded, the booking remains `CANCELLED`, and an idempotent full-balance refund request plus high-priority support ticket are created. No automatic refund is issued.

Verification: `test/payments-refund-webhook.repository.test.js` covers reversed-state event ordering; `test/postgres-integrity.test.js` exercises duplicate ride verification and late payment after parcel cancellation against disposable PostgreSQL. PR #414 passed 1,495 tests, zero failures, one skip, and Application Topology.

Remaining payment lifecycle gap: late verified success against booking states other than `CANCELLED` still needs explicit state-specific handling and tests. Payment feature activation remains disabled until approved deployment configuration and end-to-end provider verification are completed.

### 3.3 BookingEvent status scope is ambiguous in custody events

Some custody event records use `fromStatus/toStatus` values for the **leg or partner assignment**, while the parent `ParcelBooking.status` is intentionally set to `IN_TRANSIT` for a non-final handoff. Examples include `HUB_DESTINATION_CUSTODY_CONFIRMED` and `PARTNER_HUB_CUSTODY_CONFIRMED`. This is not automatically a state bug, but consumers must not interpret every BookingEvent status pair as the parent booking's status. The event contract should eventually carry an explicit aggregate/entity scope.

### 3.4 Two completion mechanisms are intentionally distinct

- Driver code verification completes ordinary direct/final-mile delivery.
- Hub/partner custody confirmation completes legs whose boundary requires a physical custody handover.

The service rejects HAT hub-boundary verification-code actions and routes them through custody handover. The exact metadata/leg-type matrix for every possible multi-leg combination still needs adversarial tests, especially where hub IDs exist without the HAT metadata marker.

### 3.5 Concurrency evidence and verification hardening

The source contains Serializable transactions, conditional updates and explicit row locks for critical claims. The follow-up hardening merged in backend PR #410 now makes `verifyCode` acquire locks in the same order as custody confirmation: delivery leg first (when present), then driver assignment. It then re-reads the assignment and checks the expected state before looking up or consuming the verification token. This aligns the driver-code and hub-custody lock order and avoids making lifecycle decisions from the pre-lock read.

PostgreSQL can surface a serialization conflict from the raw `SELECT ... FOR UPDATE` as Prisma `P2010` with SQLSTATE `40001`, rather than Prisma `P2034`. The assignment transaction retry helper now recognizes both forms and retries at most twice after the initial attempt; unrelated raw-query failures are not retried.

The disposable-PostgreSQL integration test added in PR #411 races duplicate ride pickup and delivery verification calls. It asserts exactly one successful transition, one stale-state conflict, one consumed token, one completion event, and no duplicate payout/completed-job side effects. The source-level lock-order regression test also verifies the delivery-leg → assignment sequence.

**Remaining concurrency gaps:** the real PostgreSQL race test currently exercises ride assignments without delivery legs. It does not yet prove the parcel-specific race between driver code verification and hub custody confirmation, nor partner custody completion and next-leg activation under competing transactions. Those remain explicit follow-up tests.

### 3.6 This audit does not certify production behavior

This is a source-backed code trace, not a production DB trace, provider test, end-to-end browser acceptance, load test or chaos test. Runtime feature flags and external provider state remain separate verification requirements.

## 4. Test suites that cover the traced domains

- `test/dispatch-service.test.js`
- `test/delivery-leg-dispatch.test.js`
- `test/delivery-leg-dispatch-kyc.test.js`
- `test/custody.service.test.js`
- `test/assignment-custody-recovery.test.js`
- `test/partner-execution.service.test.js`
- `test/payments-webhook.test.js`
- `test/payments-refund-webhook.repository.test.js`
- `test/payments.platform-route.test.js`
- `test/workflow-topology.test.js`
- `test/assignment-execution-eligibility.test.js` (verification lock ordering and SQLSTATE 40001 retry)
- `test/postgres-integrity.test.js` (disposable-PostgreSQL concurrent ride pickup/delivery verification)

These suites exist; this document does not claim that every transition permutation or race described above is already tested.

## 5. Automated lifecycle evidence — Application Topology

The new lifecycle analyzer now extracts direct Prisma status writes rather than relying only on state-name co-occurrence. On workflow run `46656985202` (source SHA `1d0e653413c8129eda94f665468c3afb27a1ee8e`), the generated report recorded:

- 4 modeled lifecycle aggregates and 44 documented states.
- 53 direct Prisma status-write sites across the four selected delegates.
- 9 of 40 documented transitions matched an exact static `where.status` → `data.status` write.
- 0 transitions were classified as dynamic matches by the conservative matcher.
- 26 transitions still had source/test token co-occurrence only; 5 had no co-occurrence.
- 4 documented states had no source reference; 7 had no test reference.
- 37 Prisma `Status`/`State` enums remain outside the four modeled lifecycles.

The nine exact matches include booking draft-to-matching, partner booking assignment/activation, ride draft-to-matching, driver pickup/destination custody transitions, and delivery-leg payment/activation/completion transitions. The generated artifact contains exact file paths and line numbers for each.

**Important limits:** the scanner currently recognizes the `status` field on four delegates only. It does not yet model `ParcelBooking.paymentStatus`, `PartnerAssignmentStatus`, `CustodyHandoverStatus`, `ShipmentQuoteStatus`, `PartnerPayableStatus`, `PayoutStatus` and the other unmodeled status enums. Dynamic writes such as `data.status = nextStatus`, and ordinary `update` calls without a `where.status` predicate, remain source-write inventory rather than exact transition matches. Transaction/event/guard flags are file-level signals, not proof that the corresponding evidence is in the same call or transaction.

The graph emits per-model-field nodes and literal source-observed transition edges. It does not topologically sort these state machines; lifecycle cycles may be valid, and SCC analysis is the relevant graph diagnostic.

Therefore this is a meaningful improvement in evidence quality, not completion of the whole-application lifecycle graph.

The companion Prisma enum-field inventory now maps all 37 unmodeled Status/State enums to **48 owning model fields** and finds **87 direct source status-write sites** across those fields. High-priority additions for the parcel fulfilment lifecycle are `PaymentStatus` (10 writes across booking/payment-attempt fields), `OfferStatus` (12), `PartnerAssignmentStatus` (4), `CustodyHandoverStatus` (1), `ShipmentQuoteStatus` (10), `PartnerPayableStatus` (3), `PayoutStatus` (1), `ManualOperationalSettlementStatus` (1) and `PartnerSettlementBatchStatus` (2). The remaining enums cover integrations, partner governance, hubs, driver verification and geography review and should be modeled by bounded domain groups rather than appended indiscriminately to one giant state machine. The latest generated source-observed graph contains **27 literal transition edges**, **14 initial-state writes**, **34 unresolved/dynamic write sites** and **0 strongly connected components** across the currently unmodeled enum fields. Zero observed SCCs is not proof that the real workflows are acyclic: dynamic transitions, writes through nonstandard abstractions and missing edges can hide cycles.
## 6. Required follow-up verification

1. Extend real PostgreSQL concurrency coverage from ride verification to parcel final-mile verification racing hub custody confirmation, partner custody completion and next-leg activation. The ride pickup/delivery duplicate race and leg→assignment lock ordering are now covered; the parcel/partner races remain open.
2. Add negative tests proving a non-final leg cannot complete its parent booking and a final recipient handover does.
3. Add a table-driven test for ordinary code verification versus HAT hub custody across each supported leg type and hub boundary.
4. Make BookingEvent aggregate scope explicit, then validate every consumer/projector that reads `fromStatus/toStatus`.
5. Test the customer route-aware negotiated-fare payment path against the actual deployment feature gate; do not enable payments as part of this audit.
6. Replace token-co-occurrence lifecycle graph evidence with this source-backed transition map and eventually automate extraction of state writes, transaction boundaries, guards and event emissions.

