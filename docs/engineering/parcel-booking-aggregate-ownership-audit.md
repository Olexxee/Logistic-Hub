# ParcelBooking aggregate ownership audit

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Evidence baseline:** model-ownership artifact from Application Topology run `46659974624`, backend source SHA `617590260e81e617ed251df199ffd7bfd95b5685`; detailed source references rechecked against mainline files after merge of PR #408.

## 1. Executive finding

`ParcelBooking` is one of the highest-fan-out aggregates in the backend:

- 10 non-repository Prisma write usage groups (19 source occurrences).
- 8 non-repository writing modules.
- 19 source occurrences.
- 5 repository modules also write the model: `assignments`, `cancellations`, `parcels`, `partner-pricing`, `payments`.
- Total observed write ownership spans 13 modules when repository and non-repository writers are combined.

This is not proof that all 13 modules are wrong. Several writes are metadata-only or integration-specific. It does show that booking state and booking metadata have no sufficiently explicit single write contract.

The ranking also places `BookingEvent` (10 usage groups / 9 modules / 22 occurrences) and `OperationalAuditEvent` (9 / 8 / 16) at the top. Those are cross-cutting append-only records and should be evaluated as event/audit APIs, not blindly assigned to one business domain.

## 2. Non-repository write inventory

| Module / file | Source line(s) | Write | Classification | Transaction / event evidence |
|---|---:|---|---|---|
| `dispatch/dispatch.service.js` | 172 | `updateMany` | State transition: `DRAFT → MATCHING` | Conditional status compare-and-set; booking event `PARCEL_MATCHING_REQUESTED` in the same transaction. |
| `dispatch/dispatch.service.js` | 509 | `updateMany` | State transition: `MATCHING → AWAITING_PAYMENT`; fare and idempotency snapshot fields | Conditional status compare-and-set; booking event follows in the same transaction. |
| `delivery-legs/delivery-leg-dispatch.service.js` | 635 | `updateMany` | State transition from `AWAITING_PARTNER_ASSIGNMENT` to a customer/integration-dependent next state | Conditional status/payment/client predicate; delivery-leg and assignment writes share the transaction. |
| `custody/custody.service.js` | 746 | `update` | Parent booking projection to `IN_TRANSIT` after hub custody | Serializable transaction and handover/leg/assignment locks; booking event follows, but event status pair describes leg completion rather than the parent booking transition. |
| `custody/custody.service.js` | 832 | `update` | Parent booking projection to `COMPLETED` for final recipient delivery, otherwise `IN_TRANSIT` | Serializable transaction; partner custody event and payable creation share the transaction. Event status pair is not always the parent booking's actual from/to pair. |
| `integrations/integration-shipment-events.projector.js` | 41 | `update` | Metadata only: atomic `integrationEventSequence` increment | Runs with the source event transaction; not a booking-status transition. |
| `integrations/integration-shipment.service.js` | 404 | `updateMany` | Metadata only: freeze accepted packing evidence | Conditional on integration client, booking state, payment success and null freeze timestamp; emits booking event. |
| `integrations/integration-shipment.service.js` | 532 | `updateMany` | Metadata only: record dispatch authorization timestamp | Conditional on integration client, booking state, payment success and null authorization timestamp; emits booking event. |
| `integrations/integration-shipment.service.js` | 670 | `updateMany` | State transition to `CANCELLED` and cancellation metadata | Conditional on integration client and cancellable booking states; cancels eligible legs and writes `INTEGRATION_SHIPMENT_STOPPED` event in the same transaction. |
| `integrations/integration-shipment.service.js` | 744 | `updateMany` | Guard/serialization write: `updatedAt` only | Predicate rechecks integration client, successful payment and observed booking state; no booking status change. |
| `integrations/integration-shipment.service.js` | 864 | `create` | Initial aggregate creation for integration shipment | Creates a succeeded, partner-assignment-ready booking in the integration quote transaction; related package/quote/event writes must remain atomic. |
| `parcels/customer-shipment-quotes.service.js` | 141 | `updateMany` | Metadata only: pricing assessment snapshot | Conditional draft-booking write; no booking status transition. |
| `parcels/customer-shipment-quotes.service.js` | 187 | `updateMany` | Metadata lock: update timestamp while assessing quote | Conditional draft-state compare-and-set; quote assessment runs in a Serializable transaction. |
| `parcels/customer-shipment-quotes.service.js` | 743 | `updateMany` | State transition: `DRAFT → AWAITING_PAYMENT` or `AWAITING_PARTNER_ASSIGNMENT`; fare/pricing snapshot fields | Conditional draft-state compare-and-set; delivery plan and `CUSTOMER_SHIPMENT_QUOTE_ACCEPTED` event share the transaction. |
| `partner-execution/partner-execution.service.js` | 307 | `updateMany` | Integration state transition: `AWAITING_PARTNER_ASSIGNMENT → DRIVER_ASSIGNED` | Conditional integration-client/payment/status predicate; booking event follows. |
| `partner-execution/partner-execution.service.js` | 379 | `updateMany` | Operational-trip state transition after all partner legs are accepted | Conditional status/payment predicate; event is emitted only when the booking update succeeds. |
| `partner-execution/partner-execution.service.js` | 426 | `updateMany` | Integration state transition: `DRIVER_ASSIGNED → IN_TRANSIT` | Conditional integration-client/payment/status predicate; booking event follows. |
| `partner-pricing/operational-trip-pricing.service.js` | 170 | `updateMany` | Metadata lock: update timestamp while allocating quote version | Conditional draft-state compare-and-set; quote supersession and creation occur in the same transaction. |
| `shared/jobs/driver-assignment-expiry.service.js` | 66 | `updateMany` | State transition: `AWAITING_PAYMENT → MATCHING`; clears accepted fare fields | Conditional booking/payment predicate; assignment, offer, booking and availability changes plus `ASSIGNMENT_PAYMENT_WINDOW_EXPIRED` event share one transaction. |

The table enumerates all 19 source occurrences across 10 file/method write-usage groups. The occurrences include non-status metadata writes and lock/guard writes; neither 19 occurrences nor 10 usage groups should be described as 10 booking-status transitions.

## 3. What the evidence says

### 3.1 State transitions are already mostly guarded

Dispatch, delivery-leg dispatch, customer quote acceptance, partner execution, integration stop and driver-assignment expiry use conditional `updateMany` predicates. These are compare-and-set operations that reject stale booking states.

The two custody parent-booking updates use `update` keyed by booking ID rather than an explicit expected-status predicate. They execute inside a Serializable transaction after locking the custody handover and delivery leg. This may be sufficient under the current concurrency model, but it deserves adversarial tests against concurrent booking cancellation, completion and competing handover confirmation.

### 3.2 Booking metadata is mixed with lifecycle state

The same model is used for:
- customer-visible booking status,
- payment status and fare acceptance,
- pricing snapshots,
- integration evidence freeze timestamps,
- integration dispatch authorization,
- integration event sequence,
- cancellation details,
- route quote locking.

These fields have different owners and invariants. Counting all Prisma writes as lifecycle transitions would be incorrect. The next repository boundary should distinguish state transition commands from metadata updates and integration projections.

### 3.3 BookingEvent does not always describe ParcelBooking.status

The custody hub-destination event records `DELIVERY_VERIFICATION_PENDING → COMPLETED` while the parent booking is set to `IN_TRANSIT` when another leg remains. Partner custody events similarly describe leg/partner completion while the parent booking may remain `IN_TRANSIT`.

The expiry worker emits `ASSIGNMENT_PAYMENT_WINDOW_EXPIRED` with `AWAITING_PAYMENT → FAILED` while its parent parcel booking is moved back to `MATCHING`. The event is associated with the booking but its status pair describes the assignment.

Consumers must not assume every `BookingEvent.fromStatus/toStatus` pair represents the parent booking's status. The event contract needs an explicit aggregate/entity scope (for example `PARCEL_BOOKING`, `DELIVERY_LEG`, `DRIVER_ASSIGNMENT`, `PARTNER_ASSIGNMENT`) and an aggregate ID. This is a contract/schema change and must be designed with all consumers before implementation.

### 3.4 Integration sequence and quote locks are not lifecycle transitions

The `integrationEventSequence` increment, packing evidence freeze, dispatch authorization timestamp, pricing snapshot and `updatedAt` compare-and-set writes are metadata/projection operations. They should not be forced through a booking status transition API. They do, however, need to preserve the booking transaction and idempotency guarantees.

## 4. Recommended ownership boundary

Do not centralize every business decision inside the `parcels` module. The bounded contexts retain their own guards:

- Dispatch owns matching and negotiated fare acceptance.
- Customer quote service owns customer quote acceptance and pricing snapshot generation.
- Payments owns payment settlement and payment status.
- Partner execution owns partner assignment progression.
- Custody owns physical handover and final recipient confirmation.
- Integrations owns integration-specific authorization, evidence and stop commands.
- Driver-assignment expiry worker owns expiry orchestration.

The shared persistence boundary should centralize only the canonical ParcelBooking persistence operations and event projection contracts, with the transaction client passed explicitly. A domain service should own each command's business rules; repositories should own the actual Prisma write and compare-and-set predicates. Cross-context callers should not independently invent booking status writes.

Suggested command groups:
1. `transitionParcelBookingStatus(tx, { bookingId, expectedStatus, nextStatus, actor, eventScope })`
2. `updateParcelBookingPricingSnapshot(tx, ...)`
3. `updateIntegrationBookingMetadata(tx, ...)`
4. `createParcelBookingWithInitialState(tx, ...)`
5. Explicit cancellation and payment-state commands owned by their bounded contexts.

The exact API must be derived from the full transaction call sites; do not create a generic `updateBooking(data)` escape hatch.

## 5. Required tests before centralizing writes

1. Concurrent dispatch fare acceptance versus booking cancellation.
2. Concurrent hub custody confirmation versus integration stop/cancellation.
3. Non-final hub handover leaves parent booking `IN_TRANSIT`; final recipient handover completes it.
4. Multi-leg partner acceptance advances booking only when every required partner leg is accepted.
5. Integration event sequence increments exactly once per source event under replay/concurrency.
6. Driver assignment payment expiry releases only eligible unpaid reservations and never releases when a provider attempt exists.
7. Every BookingEvent consumer handles explicit aggregate scope; no consumer infers parent booking state from a leg/assignment event.
8. All state/event/ledger/outbox writes remain atomic in the original transaction.

## 6. Scope and limitations

This is a source ownership and transaction audit, not a production data audit or proof of a live defect. It does not inspect production row states, query logs or runtime races. Static model-ownership counts include metadata-only writes and do not prove that every call site has equal risk. The recommended repository boundary must be implemented incrementally with tests and reviewed diffs.
