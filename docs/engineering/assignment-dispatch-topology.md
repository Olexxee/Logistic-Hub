# Assignment and dispatch topology

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Scope:** Source-derived dispatch, offer, assignment, executor-selection and assignment-expiry topology  
**Mode:** Read-only audit; documentation only

## 1. Executive summary

The application does not have one unified driver-matching workflow. It has three active matching lanes that converge on the `DriverAssignment` aggregate:

1. **Legacy parcel matching** — booking-scoped `DriverOffer` records in `dispatch`.
2. **Ride matching** — ride-scoped `DriverOffer` records in `rides/ride-dispatch`.
3. **Route-aware parcel matching** — delivery-leg-scoped `DeliveryLegOffer` records in `delivery-legs/delivery-leg-dispatch`.

A fourth executor lane assigns delivery legs to transport partners through `partner-execution`; it does not use either driver-offer aggregate. Execution-readiness assessment and immutable executor snapshots are a separate decision layer, not a matching/assignment record.

The three driver lanes share the `OfferStatus` enum and `DriverAssignment` model, but they do not share one offer coordinator or one transition service. Their parent aggregate, eligibility checks, payment prerequisites, route assumptions and event metadata differ.

**High-priority finding:** unpaid cancellation withdraws legacy `DriverOffer` rows and cancels existing assignments, but it does not cancel route-aware `DeliveryLegOffer` rows or cancel the related delivery legs. Route-aware offer discovery filters on leg status, not parent booking status. The fare-proposal path also omits a parent-booking cancellation check, and the customer fare-acceptance path checks the leg and offer but does not reject a cancelled parent booking. A cancelled booking can therefore retain visible offers and can reach a newly reserved `AWAITING_PAYMENT` assignment. The assignment-expiry worker then refuses to release that reservation because the parent booking is not `AWAITING_PAYMENT`. This can strand driver availability.

No code was changed in this audit.

## 2. Aggregate inventory

| Aggregate | Scope / owner | Role |
|---|---|---|
| `ParcelBooking` | Customer shipment | Booking-level status, payment status, owner, route/pricing snapshots |
| `RideBooking` | Passenger trip | Ride-level status, payment status, pickup/destination and accepted fare |
| `DeliveryLeg` | One ordered shipment execution segment | Route endpoints, sequence, execution type, leg status and custody/hub references |
| `DriverOffer` | One candidate driver for a parcel booking or ride | Legacy/ride matching, optional proposed fare and selected vehicle |
| `DeliveryLegOffer` | One candidate driver for one delivery leg | Route-aware local-driver matching, proposed fare or fixed payout |
| `DriverAssignment` | One driver reservation/execution | Driver, vehicle, agreed fare, payment window, operational status and hold/recovery flags |
| `DeliveryLegExecutionSnapshot` | One immutable executor-selection version | Selected executor, cost/payout assessment, policy version and idempotency |
| `PartnerDeliveryAssignment` | One transport partner on one delivery leg | Partner execution lifecycle, distinct from driver assignment |
| `DriverAssignmentRecovery` | Replacement process for a held/in-custody driver assignment | Release, receipt, exception evidence and replacement assignment |
| `HubDriverAssignmentRequest` / `HubDriverAssignmentEvidence` | Delegated hub dispatch | Captures dispatch authority and links request, offer and resulting assignment |

Prisma uses one `OfferStatus` enum for both `DriverOffer` and `DeliveryLegOffer`:

`OFFERED`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `WITHDRAWN`.

The shared enum does not make the two offer models interchangeable. `DriverOffer` has booking foreign keys; `DeliveryLegOffer` has a delivery-leg foreign key and additional fixed-payout, proposal and acceptance idempotency fields.

## 3. Active dispatch entry points

| Mount / route family | Service | Offer aggregate | Scope |
|---|---|---|---|
| `/api/v1/parcel-bookings/:bookingId/request-matching` and related routes | `dispatch.service.js` | `DriverOffer` | Legacy parcel booking |
| `/api/v1/ride-bookings/:rideBookingId/request-matching` and related routes | `ride-dispatch.service.js` | `DriverOffer` | Ride booking |
| `/api/v1/delivery-legs/:legId/request-matching`, hub/admin variants and related routes | `delivery-leg-dispatch.service.js` | `DeliveryLegOffer` | One parcel delivery leg |
| Partner assignment routes under `partner-execution` | `partner-execution.service.js` | None | One delivery leg assigned to a transport partner |

All are mounted by `src/app.js`. The customer-facing parcel/ride matching services are not substitutes for the route-aware per-leg dispatch service.

## 4. Matching lane A — legacy parcel booking

1. Customer requests matching while `ParcelBooking.status = DRAFT`.
2. Service rejects bookings awaiting a route-aware quote and rejects cross-state direct local-driver matching.
3. Both service zones must be active and enabled for parcel delivery.
4. Candidate drivers must meet the local-dispatch eligibility predicate, have fresh location data, cover both service zones, be inside pickup radius and have no active assignment.
5. The service creates booking-scoped `DriverOffer(status=OFFERED)` rows with a 20-minute expiry and moves the booking to `MATCHING`.
6. Drivers propose a fare and select an eligible vehicle. Fare proposal remains an `OFFERED` row with `proposedFareMinor` set.
7. Customer accepts one proposal. The transaction revalidates driver, vehicle, capability, coverage, service zones, pickup radius and offer expiry; reserves driver availability; marks the selected offer `ACCEPTED`; withdraws competing offers; moves the booking to `AWAITING_PAYMENT`; creates a direct delivery leg and a `DriverAssignment(status=AWAITING_PAYMENT)` with a 15-minute payment window.
8. Verified payment changes the assignment to `ACCEPTED`; driver execution then proceeds through the assignment/custody lifecycle.

This is a booking-scoped compatibility path. It creates its first `DIRECT` delivery leg only after fare acceptance, unlike route-aware quoting where the multi-leg plan already exists before dispatch.

## 5. Matching lane B — rides

1. Passenger requests matching while `RideBooking.status = DRAFT`.
2. Candidate drivers must be verified, FULL KYC, active, online, available, have a verified vehicle of the requested type, cover pickup and destination zones and have no active assignment.
3. Service creates `DriverOffer` rows with a 20-minute expiry and moves the ride to `MATCHING`.
4. Driver proposes a fare. The minimum is read from the ride pricing snapshot.
5. Passenger accepts one proposal. The service reserves driver availability, moves the ride to `AWAITING_PAYMENT`, marks the chosen offer `ACCEPTED`, withdraws competitors and creates a booking-scoped `DriverAssignment(status=AWAITING_PAYMENT)` with a 15-minute payment window.
6. Verified payment advances the assignment to `ACCEPTED`; driver actions and pickup/completion verification advance the ride.

Rides reuse `DriverOffer` and `DriverAssignment`, but they do not use `DeliveryLeg` or `DeliveryLegOffer`. Ride-specific status, fare and location rules remain separate.

## 6. Matching lane C — route-aware parcel delivery legs

### 6.1 Leg creation and readiness

Accepted shipment quotes feed `createMultiLegPlan` in `delivery-plan.service.js`. The route resolver determines ordered legs from the accepted route snapshot. A persisted end-to-end quote pins its one-leg topology even if hubs later become eligible. Operational quotes can create legs that remain `PLANNED` pending execution review.

`execution-readiness.service.js` assesses whether a leg is ready, validates the accepted quote/route snapshot, package facts, active zones, hubs and preceding-leg/custody prerequisites. Executor selection creates a versioned `DeliveryLegExecutionSnapshot`; it does not itself create a driver assignment or partner assignment.

### 6.2 Local-driver offers

The route-aware dispatch service accepts customer, authorized hub-operator or admin requests according to route/pricing and operational-review policy. It locks the delivery leg, validates authority and readiness, checks active service zones and finds eligible drivers for that leg's capability and pickup radius.

Eligible local-driver leg types are currently `LOCAL_PICKUP` and `FINAL_MILE`. Other leg types are rejected for local-driver matching and belong to partner execution.

The service creates `DeliveryLegOffer(status=OFFERED)` rows with a 20-minute expiry. Offers may carry:
- a `fixedPayoutMinor` pinned by a platform route tariff; or
- a fixed payout and selected driver/vehicle pinned by an immutable HAT execution snapshot; or
- no fixed payout, allowing the driver to propose a fare.

Hub-assisted dispatch may also create a `HubDriverAssignmentRequest` that captures the hub, operator, membership, dispatch permission and partner context at request time.

### 6.3 Acceptance variants

| Variant | Actor | Result |
|---|---|---|
| Fixed payout | Driver accepts an offer with a pinned payout | Revalidates driver, vehicle, capability, zones, route/tariff or HAT snapshot; reserves driver; accepts one offer and withdraws competing offers; creates assignment |
| Fare proposal | Driver proposes fare on a variable offer | Saves proposal, vehicle and idempotency payload; offer remains `OFFERED` |
| Customer fare acceptance | Booking owner selects a proposed fare | Revalidates leg/offer/vehicle/capability; accepts selected offer, withdraws competitors, moves leg to `AWAITING_PAYMENT` and creates a 15-minute assignment reservation |

Fixed-payout acceptance has different branches:
- Customer route-priced shipments can require payment after driver acceptance (`AWAITING_PAYMENT`).
- Released integration shipments and paid HAT execution can create an already accepted assignment without a new customer payment step.
- HAT execution requires the selected immutable snapshot to match the driver, vehicle, execution cost and current readiness/payout assessment.

The customer fare-acceptance route currently returns `paymentEnabled: false`. It creates an `AWAITING_PAYMENT` assignment and leg but does not move the parent booking to `AWAITING_PAYMENT` in the inspected path. Treat it as a separate, currently disabled/incomplete payment handoff—not as proof that the standard payment initialization route can proceed.

## 7. Assignment lifecycle and mutation ownership

### 7.1 Core assignment state path

`AWAITING_PAYMENT → ACCEPTED → ARRIVED_AT_PICKUP → PICKUP_CONFIRMED → IN_PROGRESS → ARRIVED_AT_DESTINATION → COMPLETED`

Exceptional terminal outcomes include `FAILED` and `CANCELLED`. This is a simplified path; custody and verification split some transitions across different modules.

| Transition / effect | Source owner |
|---|---|
| Offer accepted → assignment `AWAITING_PAYMENT` | Dispatch or delivery-leg dispatch service |
| Assignment `AWAITING_PAYMENT → ACCEPTED` | Verified payment settlement in `payments.repository.js` |
| Assignment payment window expiry → `FAILED` | Embedded `driver-assignment-expiry` worker |
| Driver arrival/start/destination | `assignments.service.js` → `assignments.repository.js` |
| Pickup/delivery proof | Verification-token path in `assignments.repository.js`, or custody handover path where hub verification is required |
| Assignment completion / delivery-leg completion | Assignment verification or custody service, depending on route and custody boundary |
| Source assignment retirement and replacement assignment | `assignments.service.js` custody-recovery workflow |
| Unpaid booking cancellation | `cancellations.repository.js` for booking-scoped offers/assignments |

The repository's `ASSIGNMENT_TRANSITIONS` map is not the entire lifecycle graph. Payment, expiry, verification, custody and recovery perform additional state changes in separate transactions. Do not infer that the map is a complete list of all valid transitions.

### 7.2 Driver availability reservation

Offer acceptance conditionally changes `DriverProfile.isAvailable` to false after revalidating active status, verification/KYC, capability, documents, vehicle, coverage, fresh location and absence of another active assignment. Assignment completion restores availability. The payment-expiry worker restores availability only when it safely releases the reservation.

This is a derived operational flag, not a substitute for the active-assignment query. Every path that creates, replaces, completes, cancels or expires an assignment must keep both controls consistent.

### 7.3 Payment expiry worker

`src/server.js` starts the driver-assignment expiry worker inside the API process. It polls every 30 seconds when work is found and idles for 60 seconds after an empty poll.

For an expired `AWAITING_PAYMENT` assignment, the worker:
- locks and rereads the assignment;
- refuses release if any payment attempt exists, because a provider attempt may still settle;
- verifies the parent booking remains `AWAITING_PAYMENT` with an eligible unpaid payment state;
- conditionally marks the assignment `FAILED`;
- releases the delivery leg to `READY_FOR_ASSIGNMENT` where applicable;
- marks the selected accepted offer `EXPIRED`;
- returns the parent parcel/ride booking to `MATCHING` for the booking-scoped paths;
- restores driver availability where the driver remains eligible; and
- writes a booking event identifying the worker.

The worker expires accepted offers attached to a payment reservation. It does not sweep every old `OFFERED` row whose `expiresAt` has elapsed.

## 8. Offer lifecycle semantics

Observed offer transitions:

- `OFFERED → ACCEPTED` when a driver is selected/accepts a fixed payout or the customer accepts a proposed fare.
- `OFFERED → WITHDRAWN` for competing offers after one offer is accepted, and for legacy booking-scoped offers during unpaid cancellation.
- `ACCEPTED → EXPIRED` when the linked assignment's payment window expires.
- Expired but unanswered offers are filtered by `expiresAt > now`; the inspected paths do not update them to `EXPIRED`.
- No `DECLINED` writer was found in the audited dispatch services/routes. Treat `DECLINED` as an enum value without a confirmed active transition until a complete reference audit proves otherwise.

The offer status is therefore not a complete time-derived state machine. An `OFFERED` row may be logically expired by timestamp while retaining the stored status `OFFERED`.

## 9. High-priority lifecycle defect — route-aware cancellation

### 9.1 Source evidence

1. `cancellations.repository.js` changes an unpaid parcel booking to `CANCELLED`, withdraws matching `DriverOffer` rows, cancels existing non-terminal `DriverAssignment` rows and restores those drivers.
2. That cancellation transaction does not update `DeliveryLegOffer` rows and does not transition the booking's `DeliveryLeg` rows to `CANCELLED`.
3. `delivery-leg-dispatch.repository.js` lists driver offers using `DeliveryLeg.status = READY_FOR_ASSIGNMENT`, offer status `OFFERED` and `expiresAt > now`; the query does not require a live/uncancelled parent booking.
4. `delivery-leg-dispatch.service.js` fare proposal checks offer status/expiry and leg readiness, but does not check the parent booking status.
5. Its customer `acceptFare` path checks booking ownership, leg readiness and offer validity, but the inspected path does not reject `ParcelBooking.status = CANCELLED`. It can set the leg to `AWAITING_PAYMENT` and create a `DriverAssignment(status=AWAITING_PAYMENT)`.
6. The assignment-expiry worker requires the parent booking itself to be `AWAITING_PAYMENT`; a reservation created under a `CANCELLED` booking is therefore not released by the normal expiry path.

### 9.2 Impact

A cancelled route-aware shipment can retain offers that remain visible to drivers. A fare proposal can be recorded after cancellation. The customer fare-acceptance path can reserve a driver and create a pending-payment assignment while the parent booking remains cancelled. Because the parent booking fails the expiry worker's eligibility predicate, the assignment and driver-availability reservation can become stranded.

Fixed-payout acceptance has additional parent-booking checks for ordinary customer/integration route flows. Its HAT branch uses payment/release/snapshot checks and should be separately tested against a paid booking in `CANCELLATION_PENDING`; the inspected HAT predicate does not itself require the parent booking to remain in an executable status.

### 9.3 Required correction and adversarial tests

Do not patch only the cancellation handler. Enforce the invariant at both sides of the transaction:

- Cancellation must atomically withdraw every active offer model for the booking and cancel/revoke unstarted delivery legs and reservations according to the paid/unpaid cancellation policy.
- Every route-aware offer discovery, proposal and acceptance operation must verify the current parent booking state inside the same transaction as the leg/offer mutation.
- Customer fare acceptance must require an explicitly eligible parent booking state and must update booking, leg, offer and assignment states consistently.
- HAT/fixed-payout acceptance must reject cancellation-pending and terminal parent states unless a separately approved operational recovery policy explicitly permits execution.
- Expiry must be able to safely resolve orphaned reservations, but it must not release an assignment while a provider payment attempt may still settle.

Minimum tests:
1. Unpaid route-aware parcel cancellation withdraws all `DeliveryLegOffer` rows and cancels/releases eligible legs.
2. Driver offer discovery hides offers whose parent booking is cancelled or cancellation-pending.
3. Fare proposal after cancellation is rejected without mutating the offer.
4. Customer fare acceptance after cancellation is rejected and creates no assignment.
5. Concurrent cancellation and fare acceptance produce exactly one valid outcome.
6. HAT fixed-payout acceptance after paid cancellation enters review is rejected.
7. A deliberately seeded orphan assignment under a cancelled booking is surfaced to reconciliation/operations and is not silently released if a payment attempt exists.
8. Replays after cancellation do not recreate or return an executable assignment.

## 10. Other control gaps and review candidates

- **Unanswered offer expiry:** expired offers remain stored as `OFFERED`; no standalone offer-expiry worker was found. Decide whether timestamp filtering is sufficient or whether an explicit expiry transition/audit event is required.
- **Unused enum states:** `DECLINED` is present in `OfferStatus`, but no active writer was found in the audited services. Verify all references before removing or implementing it.
- **Multiple offer owners:** `DriverOffer` and `DeliveryLegOffer` share an enum but have different parent aggregates and idempotency structures. Keep their state transitions explicit rather than hiding them behind a generic offer repository.
- **Transition ownership spread:** assignment state is changed by payments, expiry, assignments, verification and custody modules. A single aggregate owner or explicit transition contract is needed to prevent future drift.
- **Parent/child state invariants:** booking, delivery-leg, offer and assignment transitions must be tested as one transactional outcome, especially cancellation, payment expiry, recovery and multi-leg progression.
- **Partner executor lane:** `PartnerDeliveryAssignment` is a separate lifecycle (`ASSIGNED → ACCEPTED → IN_TRANSIT → COMPLETED`, with failure/cancellation outcomes). It should be mapped beside, not folded into, `DriverAssignment`.

## 11. Candidate prerequisite DAG

Topological ordering applies to prerequisites, not to every lifecycle transition. The following is a candidate prerequisite order for a route-aware parcel leg:

| Rank | Prerequisite | Enables |
|---:|---|---|
| 0 | Booking accepted with immutable route/pricing snapshot | Route plan creation |
| 1 | Delivery legs materialized from accepted route | Per-leg readiness assessment |
| 2 | Previous leg/custody and current serviceability checks pass | Leg becomes dispatchable |
| 3 | Executor readiness assessment | Executor selection |
| 4 | Immutable executor snapshot or eligible partner agreement/quote | Correct dispatch lane |
| 5 | Driver offer or partner assignment request | Candidate execution |
| 6 | Offer acceptance / partner acceptance | Assignment reservation |
| 7 | Required customer payment verified, or already-paid operational/integration authorization validated | Execution start |
| 8 | Driver/partner pickup and custody evidence | In-transit execution |
| 9 | Destination receipt / recipient verification | Leg completion |
| 10 | Next-leg prerequisites pass, or final leg completes | Next leg activation / booking completion |

Separate branches include cancellation, payment expiry, execution hold, custody recovery, failed delivery, partner reconciliation and financial settlement. They must not be forced into this happy-path DAG as if they were ordinary forward transitions.

## 12. Verification boundary and next work

This audit used current repository source, Prisma schema, mounted route definitions, worker startup and existing test files. It did not query production booking/offer/assignment rows, invoke live endpoints, inspect provider state or run the test suite. The cancellation defect is a source-derived reachable path; no claim is made that a production customer or driver has experienced it.

Next implementation sequence:
1. Add regression tests for the route-aware cancellation/acceptance defect before changing behavior.
2. Define the booking/leg/offer/assignment transition contract and shared parent-state predicates.
3. Fix cancellation and route-aware acceptance atomically, including paid cancellation/HAT policy.
4. Add an orphan-assignment reconciliation view for records that predate the fix.
5. Then consolidate assignment transition ownership and map partner execution/custody recovery as adjacent executor workflows.

No application code or database data was changed for this document.

---

## 12. 15 December 2026 topology update — LGA service coverage

The current dispatch topology still uses `ServiceZone` as the service-coverage endpoint:
- `DriverCoverage` is unique on driver + `serviceZoneId` + `serviceType`.
- `driver-dispatch-eligibility.js` requires coverage rows whose related service zone is active and has effective availability.
- Legacy parcel matching checks driver coverage for both booking endpoint zone IDs.
- Route-aware delivery-leg dispatch checks active endpoint zones and route availability, then evaluates driver/vehicle capabilities and other eligibility predicates.

Driver verification, KYC, vehicle capability, driver capability, fresh location, pickup radius, online/available state and active-assignment constraints are separate from region activation and should remain independently owned.

Target change: coverage should reference an explicit LGA-service activation, not merely a State region/service pair. Dispatch must resolve each endpoint to the selected LGA and requested service activation before considering driver coverage. Do not remove the runtime eligibility predicates above.

This is not implemented yet. See [the LGA service capability topology audit](service-region-lga-service-capability-topology-audit.md).

---

## 13. Ride dispatch and frontend coverage are still State-zone keyed

The ride dispatch source requires driver coverage for both pickup and destination `ServiceZone` IDs with service type `PASSENGER_RIDE`. The parcel dispatch and delivery-leg paths use the same region-level coverage model.

The frontend Dispatch Coverage page selects a driver + State service zone + service type. Driver Operations displays coverage against a zone. Neither workspace can assign or inspect coverage for an individual selected LGA.

Target: preserve independent driver verification, vehicle capability and online/availability lifecycle. Change the coverage target to an exact active LGA-service activation, and require both ride endpoints to resolve to active Passenger Ride assignments before driver selection. Region activation and LGA service activation must not require any driver assignment.

See [the service-region/LGA capability audit](service-region-lga-service-capability-topology-audit.md).
