# Partner execution and custody topology

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Scope:** Transport-partner execution, custody handovers, hub intake and driver/hub recovery  
**Mode:** Read-only source audit; documentation only

## 1. Executive summary

The delivery-leg executor topology has two distinct execution aggregates:

- `DriverAssignment` for a platform-managed individual driver.
- `PartnerDeliveryAssignment` for a transport partner.

They converge on the same `DeliveryLeg`, but they do not share a state machine or lifecycle owner. Partner assignment is created and accepted/started by `partner-execution`; partner completion is recorded by the custody confirmation path. A partner cannot complete its assignment through the partner-execution API alone.

Custody is a separate, two-party confirmation aggregate. `CustodyHandover` records the transfer of physical possession between sender, driver, hub, transport partner or recipient. Confirmation may also complete an assignment, update a delivery leg, create hub intake evidence, create a partner payable, or activate the next leg.

There are two separate driver recovery aggregates:
- `DriverAssignmentRecovery`: controlled driver-to-driver replacement after an execution hold, with release and receipt evidence.
- `DriverAssignmentHubRecovery`: controlled diversion to a hub for physical receipt, investigation and route-approved continuation.

**High-priority cancellation boundary:** partner assignment creation checks that the booking is paid and the leg is ready, but for ordinary customer bookings it does not require the parent booking to remain executable. Paid customer cancellation moves the booking to `CANCELLATION_PENDING` without cancelling delivery legs or existing offers/assignments. The partner assignment path can therefore still assign a paid leg while the parent booking is awaiting cancellation review. Custody handover creation also checks payment and leg terminal state, not the parent booking state. Whether paid cancellation should immediately hold execution is a product/operations policy that must be made explicit and enforced consistently.

No application code or production data was changed.

## 2. Aggregate and state inventory

| Aggregate | States / role |
|---|---|
| `PartnerDeliveryAssignment` | `ASSIGNED → ACCEPTED → IN_TRANSIT → COMPLETED`; enum also includes `FAILED` and `CANCELLED`, but no writer for those outcomes was found in the audited partner/custody paths |
| `CustodyHandover` | `PENDING_CONFIRMATION → CONFIRMED / REJECTED / EXPIRED`; enum includes `CANCELLED`, but no active cancellation writer was found in the audited custody service/routes |
| `HubIntakeRecord` | `RECEIVED → RELEASED`, with `EXCEPTION` available for intake exceptions |
| `HubIntakeDisposition` | `HELD → ROUTE_APPROVED → RELEASED`, or remains held for investigation |
| `DriverAssignmentRecovery` | `PENDING_RELEASE → PENDING_RECEIPT → CONFIRMED`; may be cancelled before completion; a release exception is separately authorized with evidence |
| `DriverAssignmentHubRecovery` | `PENDING_RECEIPT → CONFIRMED` or `CANCELLED` before physical receipt |
| `OperationalCase` | `OPEN → TRIAGED → IN_PROGRESS → RESOLVED / CLOSED`; carries safety, failed-handover, damage, loss, delivery and route exception context |
| `PartnerPayable` | Created after verified custody completion, then enters the separate finance approval/batch/reconciliation lifecycle documented in the financial topology |

The enum is not proof that every state is reachable. Current source writers, not enum membership alone, determine the implemented transition graph.

## 3. Partner execution lifecycle

### 3.1 Assignment creation

The admin route `POST /admin/delivery-legs/:legId/partner-assignment` calls `partner-execution.assignLeg`. The service:

1. Enforces an idempotency key and replays only when the key maps to the same leg and partner.
2. Requires an eligible partner-executed leg: normally `INTERSTATE_TRANSPORT`, or a qualifying operational-trip / HAT `HUB_TRANSFER` leg.
3. Requires `DeliveryLeg.status = READY_FOR_ASSIGNMENT` and `ParcelBooking.paymentStatus = SUCCEEDED`.
4. For integration bookings, also requires the expected booking state and integration dispatch authorization.
5. Requires an accepted shipment quote/partner agreement or a pinned operational/HAT execution snapshot.
6. Revalidates active agreement, partner verification/status, currency and effective dates.
7. Rejects an existing active partner assignment on the same leg.
8. Atomically claims the leg as `ASSIGNED`, creates `PartnerDeliveryAssignment(status=ASSIGNED)` and writes an operational audit event.

For ordinary customer-paid bookings, the inspected assignment predicate does not require `ParcelBooking.status` to be an executable state. It checks payment success and leg readiness. That matters when a paid booking has entered `CANCELLATION_PENDING`.

### 3.2 Partner acceptance and start

Partner operator routes require an active partner membership.

- `acceptAssignment`: `ASSIGNED → ACCEPTED`; it records audit evidence. The delivery leg remains `ASSIGNED`.
- `startAssignment`: `ACCEPTED → IN_TRANSIT` and `DeliveryLeg.status = IN_TRANSIT`.
- For integration shipments, start can also advance the booking from `DRIVER_ASSIGNED` to `IN_TRANSIT` and project the source event to the integration event stream.

There is no partner-side completion endpoint in the inspected router. Completion is driven by custody confirmation.

### 3.3 Partner completion

When a transport partner hands the parcel to its destination hub—or, for a supported integration end-to-end final leg without a destination hub, directly to the verified recipient—the receiving party confirms the custody handover.

The custody transaction then:
- requires the partner assignment to be `IN_TRANSIT`;
- conditionally changes it to `COMPLETED`;
- changes the delivery leg from `IN_TRANSIT` to `COMPLETED`;
- upserts a `PartnerPayable` for the agreed transport charge;
- activates the next planned leg when one exists and no HAT operational review is pending;
- updates the booking to `IN_TRANSIT` for a hub handoff or `COMPLETED` for the supported final recipient handoff;
- writes booking/audit events and projects integration shipment events.

The payable is created from custody-confirmed completion, not merely partner acceptance or start.

## 4. Custody handover lifecycle

### 4.1 Initiation

`createHandover` runs in a transaction and locks the delivery leg and relevant driver assignment. It requires:
- an active user;
- a real booking/leg relationship;
- a paid booking;
- a non-terminal delivery leg;
- no unresolved execution hold on the participating driver;
- valid releasing and receiving parties, with actor authorization;
- correct party-specific state (e.g. driver arrived at hub, partner in transit, partner accepted before hub release);
- required hub intake and recovery disposition where the releasing party is a hub;
- no other unexpired pending handover on the leg.

The handover starts as `PENDING_CONFIRMATION`, records release condition/evidence and expires after 24 hours.

### 4.2 Confirmation and rejection

Only the receiving party may confirm; the initiating user cannot confirm their own handover. The confirmation transaction locks the handover and leg and revalidates the receiver's authority.

- If expired, it records `EXPIRED`.
- If rejected, it records `REJECTED`, preserves receipt condition/evidence and creates a high-priority `FAILED_HANDOVER` operational case.
- If confirmed, it records `CONFIRMED` and performs the party-specific custody side effects.

There is no separate handover-expiry worker in the inspected runtime. Expiration is handled lazily when a later handover is initiated or the receiver attempts confirmation. The `CANCELLED` enum value has no confirmed active writer in the audited paths.

### 4.3 Party-specific effects

| Transfer | Confirmation effect |
|---|---|
| Driver → hub | Driver assignment `ARRIVED_AT_DESTINATION → COMPLETED`; delivery leg completes; driver availability restored; eligible completion-linked `DriverPayout` record created; next leg may activate |
| Hub → driver | Receiving assignment `ARRIVED_AT_PICKUP → PICKUP_CONFIRMED`; pickup custody event is recorded |
| Hub → partner | Requires partner assignment `ACCEPTED`; hub intake is released; package-level custody intervals close; partner must separately start its assignment |
| Partner → hub | Requires partner assignment `IN_TRANSIT`; partner assignment and leg complete; partner payable is created; next leg may activate |
| Partner → recipient | Only supported for an integration end-to-end `INTERSTATE_TRANSPORT` leg with no destination hub and no later leg; completes partner assignment, leg and booking |

A custody handover is therefore not merely a status update. It is a physical-possession assertion that can atomically trigger execution and financial consequences.

## 5. Hub intake and continuation

### 5.1 Intake

Confirmed arrival at a hub creates or updates a `HubIntakeRecord(status=RECEIVED)` with:
- measured weight and optional dimensions/volume;
- receipt condition and evidence;
- receiving operator;
- package-level accepted/rejected attributions where supplied;
- package custody opening events where required.

Hub capacity, accepted parcel types, active status and service-zone relationships are validated. Releasing the parcel to a driver or partner changes the intake record to `RELEASED`; accepted package-level custody intervals must have matching opening evidence before they can be closed.

### 5.2 Driver safety recovery to hub

Admin hub recovery is not ordinary hub intake. It requires:
- an active safety hold on the source driver assignment;
- a matching open safety operational case;
- a compatible active hub in one of the leg's service zones;
- no pending handover, no existing active hub intake and no competing recovery.

It creates `DriverAssignmentHubRecovery(status=PENDING_RECEIPT)`. The hub operator records physical receipt, measured weight/dimensions, condition and evidence. The transaction marks the source assignment `FAILED`, clears the execution hold and creates a `HubIntakeRecord(status=RECEIVED)`; the recovery becomes `CONFIRMED`.

### 5.3 Disposition and route-approved continuation

After intake, operations must choose:
- `HOLD_FOR_INVESTIGATION`: disposition remains `HELD`; or
- `CONTINUE_DELIVERY`: requires a valid destination zone/hub, no unresolved blocking case, and no conflicting future legs.

Continuation fails the source delivery leg and creates a new `PLANNED` continuation leg from the recovery hub. Same-state continuation can be `FINAL_MILE`; cross-state continuation requires a destination hub and becomes `INTERSTATE_TRANSPORT`. The disposition becomes `ROUTE_APPROVED`.

The exact executor is selected later through an immutable execution snapshot. The hub can release the parcel only on that approved continuation leg and only to the exact driver or partner pinned by the snapshot. After confirmed release, the disposition becomes `RELEASED`.

## 6. Driver-to-driver custody recovery

This is a different recovery aggregate from hub recovery.

1. Admin initiates recovery for a source assignment that is in custody and under an execution hold, selecting a replacement driver and vehicle.
2. `DriverAssignmentRecovery` starts `PENDING_RELEASE`.
3. The source driver confirms physical release with evidence, or an authorized admin records a release exception with reason/evidence. The recovery advances to `PENDING_RECEIPT`.
4. The replacement driver confirms physical receipt with condition/evidence.
5. The transaction retires the source assignment as `FAILED`, creates a replacement assignment as `IN_PROGRESS`, links the recovery to it, and marks recovery `CONFIRMED`.
6. The recovery may be cancelled before final receipt under its cancellation rules.

The source assignment is not simply reassigned in place. A new assignment preserves the identity of the replacement executor and the audit trail. The one-active-assignment-per-booking/leg integrity rules are protected by retiring the source before creating the replacement inside the same serializable transaction.

## 7. Cancellation and execution boundary

### 7.1 Unpaid cancellation

The cancellation repository handles booking-scoped `DriverOffer` rows and existing assignments, but it does not transition delivery legs or withdraw `DeliveryLegOffer` rows. The route-aware offer/assignment gap is documented in the assignment-dispatch topology.

### 7.2 Paid cancellation

Paid cancellation changes the parent booking to `CANCELLATION_PENDING`, creates a refund-review request/support ticket and does not issue a provider refund. In the inspected cancellation path it does not cancel delivery legs, withdraw offers, cancel partner assignments or place an execution hold.

The partner assignment service requires payment success and a ready leg, but ordinary customer-booking assignment does not require the parent booking to remain executable. Custody handover initiation also requires payment success and a non-terminal leg, but does not reject `CANCELLATION_PENDING` by booking state.

**Policy decision required:** determine whether paid cancellation means (a) execution is held immediately pending review, or (b) delivery continues while only the refund decision is pending. The current source does not make that contract explicit across partner assignment, local driver dispatch and custody. If execution must stop, enforce the hold in assignment creation, partner acceptance/start, driver actions and custody initiation/confirmation—not only in the cancellation endpoint. If execution may continue, record the authorized exception and make customer-facing cancellation/refund language accurately describe that behavior.

## 8. Unresolved state and ownership gaps

1. `PartnerAssignmentStatus.FAILED` and `CANCELLED` exist in Prisma, but no writer was found in the audited partner execution/custody paths. Partner failure, replacement and cancellation ownership must be defined.
2. `CustodyHandoverStatus.CANCELLED` exists, but no active handover cancellation writer was found in the audited service/routes.
3. Handover expiry is lazy; no scheduled expiry worker was found. Decide whether the pending-handover query and lazy expiration provide sufficient operational visibility.
4. Partner assignment completion is owned by custody confirmation, not partner-execution. This boundary must remain explicit in API docs and tests.
5. Paid cancellation has no single execution-stop policy shared across local-driver dispatch, partner assignment and custody.
6. Hub recovery and driver-to-driver recovery have different invariants and must not be collapsed into one generic recovery status machine.
7. `PartnerPayable` creation is downstream of custody-confirmed completion. It is not proof of bank/provider settlement; see the financial lifecycle topology.

## 9. Candidate prerequisite order

For a partner-executed leg:

| Rank | Prerequisite | Enables |
|---:|---|---|
| 0 | Accepted booking quote and immutable route snapshot | Delivery-leg plan |
| 1 | Previous leg/custody complete; leg readiness passes | Partner-executable leg |
| 2 | Accepted partner agreement/rate card or pinned executor snapshot | Partner eligibility |
| 3 | Paid booking and dispatch authorization | Partner assignment creation |
| 4 | Partner assignment accepted by authorized partner operator | Start permission |
| 5 | Partner starts assignment | Leg enters transit |
| 6 | Receiving hub/recipient confirms custody | Assignment and leg completion |
| 7 | Partner payable is created | Finance approval and settlement workflow |
| 8 | Next leg activated or final booking completed | Subsequent execution / fulfilment closure |

For a recovered driver assignment, a separate prerequisite chain is required: active safety case + execution hold → authorized recovery → physical receipt at hub → intake validation → disposition decision → route-approved continuation leg → immutable executor snapshot → exact executor handover.

Do not topologically sort these lifecycle graphs as if they were acyclic. Retry, rejection, hold, recovery and cancellation paths create legitimate cycles or branches. Topological sorting is reserved for the prerequisite DAGs.

## 10. Verification boundary and next work

The audit inspected current source, Prisma enums/models, mounted partner/custody routes and existing partner/custody tests. It did not query production partner assignments, custody handovers, hub intake rows, operational cases or bank/provider records. It did not run the test suite or invoke live endpoints.

Next sequence:
1. Decide the paid-cancellation execution policy.
2. Add adversarial tests for cancellation racing with partner assignment and custody handover.
3. Define explicit partner assignment failure/cancellation/replacement transitions.
4. Decide whether custody handover expiry needs an embedded worker and operational queue.
5. Preserve separate recovery aggregates and add end-to-end tests for source assignment, hub intake, disposition, continuation leg and exact executor handover.

No application code or database data was changed for this document.

---

## 11. Service-region endpoint granularity — 15 December 2026

The current delivery route planner and delivery-leg dispatch still use `ServiceZone` IDs as origin/destination endpoints. Hub-assisted planning selects hubs by `serviceZoneId`, validates Parcel Delivery availability through the hub's region and stores region IDs in each leg. Partner quote assessment similarly resolves a route and persists region-level route and rate-card snapshots; partner execution validates the pinned agreement/rate-card/version and package-rate facts before execution.

These checks are valid execution and commercial controls. They should not block region activation or LGA service activation. The target route and partner-rate endpoint must identify the selected LGA-service combination, while delivery-leg snapshots preserve historical ServiceZone IDs, hub IDs, exact partner/rate-card versions and operational handovers.

Hub custody remains a distinct state machine: active hub membership, correct leg association, confirmed intake, authorized operation and handover/receipt are required where applicable. Geographic refactoring must not weaken those controls or conflate hub custody with service-region availability.

See [the service-region/LGA capability topology audit](service-region-lga-service-capability-topology-audit.md).
