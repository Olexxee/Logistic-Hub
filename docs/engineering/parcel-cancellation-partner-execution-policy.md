# Parcel cancellation and partner execution policy

**Status:** Canonical operational policy for the first-release parcel workflow  
**Scope:** Customer cancellation requests, partner assignment, partner execution, custody completion, partner payable, refund review and settlement.  
**Applies to:** Parcel Delivery. Ride cancellation behavior is not changed by this document.

## 1. Governing principle

A cancellation request is a request for operational review, not proof that fulfilment has stopped and not a terminal state for a parcel already in custody. The system must prevent new work from starting after a paid cancellation request while preserving the chain of custody until the parcel reaches an approved safe outcome.

Cancellation, custody resolution, customer refund and partner compensation are separate decisions. None may be inferred solely from another.

## 2. State policy

| State when cancellation is requested | Immediate system behavior | Required resolution |
|---|---|---|
| Paid; no partner assigned | Keep booking in `CANCELLATION_PENDING`; freeze all new partner/driver assignment and dispatch. | Staff review the refund request and confirm no executor has taken custody. |
| Partner assigned; not accepted | Freeze acceptance and transit start. Notify active partner members. | Partner member explicitly acknowledges cancellation; system records the actor/reason and cancels the assignment and leg. |
| Partner accepted; not in transit | Freeze transit start. Do not treat acceptance as completed service. | Partner member acknowledges cancellation only if no custody handover is pending; unresolved acknowledgement remains an operational exception. |
| Partner in transit | Do not force-cancel the assignment or mark the leg/booking cancelled. | Require custody-confirmed handover to an approved origin or destination hub. At an intermediate hub, defer full contracted payable pending evidence-based compensation review. |
| Local driver assigned; no pickup recorded | Withdraw unaccepted offers, notify the driver, and block any new custody transfer to the driver. | Keep the assignment frozen for operational intervention; do not silently delete the accepted assignment. |
| Local driver in custody | Do not force-cancel the assignment or mark the booking cancelled. | Require custody-confirmed handover to an approved hub; preserve cancellation review and defer driver payout for review. |
| Parcel received at a hub | Freeze further dispatch and release while cancellation review is open. | Preserve intake and package custody evidence; an authorized operator records the final disposition and any permitted return/release route. |
| Custody-confirmed delivery/completion already occurred | Do not rewrite completed custody or fulfilment history as cancelled. | Resolve the customer request through support/refund review and any substantiated partner payable/adjustment. |

## 3. Transition guards

- Partner assignment creation and local-driver matching must reject a booking in `CANCELLATION_PENDING`, regardless of payment or integration origin.
- Driver fare proposal/acceptance and partner assignment acceptance must reject a booking in `CANCELLATION_PENDING`, including idempotent replay paths.
- Partner transit start must reject a booking in `CANCELLATION_PENDING` unless the assignment was already `IN_TRANSIT` (a replay may return the existing state but must not transition it).
- A paid cancellation request must lock the parcel booking row, withdraw unaccepted local-driver offers, and notify active partner members and assigned local drivers. Pre-transit partner assignments require partner acknowledgement; local-driver assignments without a driver acknowledgement flow remain frozen for operational intervention.
- A partner may acknowledge cancellation only while its assignment is `ASSIGNED` or `ACCEPTED`, the booking is cancellation-pending, and no custody handover is awaiting confirmation. Acknowledgement records the actor/reason, marks the assignment and leg cancelled, and is idempotent.
- An in-transit partner assignment cannot be cancelled by acknowledgement. A confirmed partner-to-hub handover completes that partner leg and creates the payable under the existing custody workflow, but it must leave the booking in `CANCELLATION_PENDING`, must not activate a later leg, and must open an operational hold case.
- Hub-to-driver and hub-to-partner release is blocked while the booking remains cancellation-pending.
- These checks must be performed inside the same database transaction that claims or changes the assignment/leg state. A preflight-only check is insufficient.
- Existing `IN_TRANSIT` assignments may complete only through the normal custody workflow; cancellation must not bypass custody validation.
- Cancellation must never overwrite a custody-confirmed completion state or manufacture completion without the required handover evidence.
- A repeated cancellation request is idempotent or returns a stable conflict; it must not create duplicate refund requests, support tickets or operational events.

## 4. Partner payable and adjustments

- Assignment, acceptance and transit start do not create a payable.
- A payable may be generated only from the existing verified partner-earning/custody assessment after the required custody interval has been closed with valid evidence.
- A cancellation request alone neither creates a payable nor automatically reverses an otherwise earned payable.
- The contracted transport amount is a commercial reference, not automatic proof that the full amount is earned.
- Any cancellation-related decrease, increase or reversal must use the existing payable-adjustment workflow, include a reason and supporting operational evidence, and require a different administrator to approve it.
- A payable already in a settlement batch or reconciled state is not silently rewritten. Disputes and recovery must be represented through explicit financial controls.

## 5. Refund and settlement separation

- A captured customer payment may produce a refund request for review; creating the request does not issue a provider refund.
- Refund approval/processing is independent of partner payable approval.
- Partner payable approval, settlement-batch approval and evidence-based reconciliation remain separate gates.
- A cancellation does not authorize a bank transfer, provider refund or ledger posting by itself.
- Amounts remain integer minor units with currency recorded. Customer payable, platform charges and partner transport charge must not be conflated.

## 6. Audit and evidence requirements

Record the requesting actor, decision actor, reason, timestamps, before/after state, assignment and delivery-leg identifiers, custody handover identifiers, package-level evidence references, refund request reference and payable adjustment references as applicable.

Append-only custody package events and operational audit records must not be deleted, rewritten or bypassed to make cancellation appear complete. Synthetic test cleanup must preserve immutable ledger dependencies and must run only against disposable CI PostgreSQL.

## 7. Explicit non-goals

This policy does not authorize direct partner-to-recipient completion where the existing custody rules prohibit it, does not invent an unmodeled return route, does not auto-approve refunds or payables, and does not alter ride cancellation behavior. If the product has no approved safe-custody route for a particular in-transit parcel, the correct result is an operational exception requiring staff intervention—not a fabricated terminal state.

## 8. Acceptance criteria

1. Assignment creation is blocked after paid cancellation is requested.
2. Acceptance and transit start are blocked after paid cancellation is requested.
3. Existing in-transit work is not silently cancelled and can reach only a custody-confirmed safe outcome.
4. Cancellation does not directly create, zero, approve or settle a partner payable.
5. Verified custody completion remains immutable and any payable adjustment uses the existing reasoned, dual-control adjustment workflow.
6. Refund request creation remains distinct from provider refund execution.
7. Integration/unit tests exercise the state guards and custody/payable boundary only against ephemeral GitHub Actions PostgreSQL.

## 9. Implementation status

The current implementation adds transactional guards to partner assignment, partner acceptance and partner transit start, and cancellation guards to local-driver matching, driver fare proposal and fare acceptance. Driver offer listing excludes cancellation-pending bookings. Paid cancellation requests lock the booking row, withdraw unaccepted local-driver offers, and notify active partner members and assigned local drivers. Partner members can acknowledge cancellation for `ASSIGNED` or `ACCEPTED` work; active local-driver assignments without a driver acknowledgement flow remain frozen for operational intervention. In-transit executors must use custody-confirmed handover to an approved hub. Both partner and local-driver hub arrivals preserve `CANCELLATION_PENDING`, do not activate later legs, and create an operational hold case; local-driver payout is flagged for review. Intermediate-hub partner safe stops do not create the full contracted payable; compensation is deferred for evidence-based review. Pre-existing hub-release handovers cannot be confirmed after cancellation begins. Ordinary completion webhook projection is suppressed during cancellation hold. This does not yet implement the final administrative disposition/release or refund approval workflow.
