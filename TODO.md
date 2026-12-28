# Implementation TODO

**Last reviewed:** 28 December 2026  
**Baseline:** `main` at `31fcb49e78f911bbeebca3dad652afc3b1d8acd5` (PR #493)  
**Scope:** Current backend runtime blocker and the audited parcel-cancellation follow-up work.

## Execution order

Work is dependency-ordered. Do not start the deferred cancellation implementation until the active runtime error has been reproduced, diagnosed, corrected and covered by regression tests.

### P0 — Resolve the active runtime error

- [ ] Obtain the exact runtime error message, stack trace and the operation that triggers it.
- [ ] Identify the affected environment (local, Render production, or another deployment), service/version and approximate occurrence time.
- [ ] Reproduce the failure without using disposable or destructive production data.
- [ ] Trace the failing request/job through route/controller, service, persistence and external dependencies as applicable.
- [ ] Implement the smallest scoped correction after the cause is established.
- [ ] Add a regression test and run the relevant targeted tests plus required CI checks.
- [ ] Verify the deployed/runtime behavior before closing this blocker.

**Status:** BLOCKED — error details and reproduction evidence have not yet been supplied in this work session. No cause is assumed.

### P1 — Cancellation/refund state-integrity correction

**Audit finding:** `finance.repository.js` currently restores a cancellation-related booking to the prior booking status when an administrator rejects its refund request. This conflates two independent decisions: refund eligibility and operational cancellation disposition.

- [ ] Remove the implicit booking-state rollback from refund rejection.
- [ ] Ensure refund rejection cannot reactivate dispatch, restore an obsolete `IN_TRANSIT` state, or overwrite a custody-confirmed hub arrival/completion.
- [ ] Model/record cancellation disposition independently from refund approval/rejection.
- [ ] Reconcile any operational decision against current assignment, delivery-leg and custody state inside the transaction.
- [ ] Preserve append-only booking and operational audit events.
- [ ] Add regression tests for refund rejection both before custody transfer and after custody-confirmed hub receipt.
- [ ] Verify concurrency behavior under PostgreSQL; do not rely only on mocked unit tests.

**Safety invariant:** Rejecting a refund must never, by itself, resume delivery or reverse a physical custody transition.

### P2 — Local-driver cancellation acknowledgement and pre-custody revocation

**Audit finding:** Paid cancellation freezes dispatch and notifies assigned local drivers, but the inspected dispatch routes do not expose a dedicated driver acknowledgement/revocation flow. An accepted assignment can remain attached to a cancellation-pending booking and require manual intervention.

- [ ] Audit the complete local-driver assignment lifecycle, including matching, offer acceptance, pickup/custody creation, assignment completion, payout eligibility and replay paths.
- [ ] Define an authenticated driver acknowledgement endpoint for cancellation.
- [ ] Permit assignment revocation only when no custody transfer has been confirmed and no parcel is physically held by that driver.
- [ ] Recheck booking and assignment state transactionally; lock/claim the relevant rows and fail closed on races.
- [ ] Make acknowledgement idempotent and record actor, reason, timestamp and before/after state.
- [ ] Ensure a revoked assignment cannot later confirm custody, progress the leg or create a payout.
- [ ] Keep already-in-custody assignments on the safe-stop-to-approved-hub path; do not force-cancel them.
- [ ] Add PostgreSQL integration tests for concurrent pickup/acknowledgement and replay behavior.

### P3 — Cancellation-specific hub disposition and return execution

**Audit finding:** Existing `setAdminHubIntakeDisposition` supports `HOLD_FOR_INVESTIGATION` and `CONTINUE_DELIVERY` for confirmed `DriverAssignmentHubRecovery` intake and expects an `IN_TRANSIT` booking. Cancellation safe-stop leaves the booking `CANCELLATION_PENDING`, so that disposition path cannot resolve it.

- [ ] Audit all hub-intake, hub-recovery, package custody, release and return-routing paths before designing a new transition.
- [ ] Support cancellation-held parcels received through the normal custody workflow, without requiring a recovery-only record.
- [ ] Preserve the confirmed handover, package condition, intake and custody evidence.
- [ ] Provide an authorized, reasoned administrative hold/disposition path for `CANCELLATION_PENDING` parcels.
- [ ] Define explicit release/return-to-sender authorization and routing prerequisites; do not treat `CONTINUE_DELIVERY` as a return.
- [ ] Require a real custody-confirmed handover for every physical movement. A return request or administrative decision is not proof of return.
- [ ] Keep dispatch/release blocked until the selected disposition is authorized and the next custody handover is valid.
- [ ] Preserve financial separation: no automatic refund, partner payable reversal or payout on hub disposition.
- [ ] Add PostgreSQL integration coverage for hub receipt, hold, authorized return progression, replay and concurrent release attempts.

### P4 — End-to-end cancellation and financial acceptance

- [ ] Verify cancellation behavior across local-driver and partner execution paths.
- [ ] Verify customer refund review remains separate from partner payable approval, compensation review and settlement.
- [ ] Verify ambiguous payment-provider submission outcomes remain locked for reconciliation and cannot be blindly resubmitted.
- [ ] Verify operational cases are created/reused without duplicates and are actionable by the appropriate operator.
- [ ] Verify API/OpenAPI, frontend contracts and operator/customer messaging match the implemented state machine.
- [ ] Run the complete required backend CI and PostgreSQL integration suite.
- [ ] Record deployment and role-separated acceptance separately from code/CI completion.

## Existing safeguards to preserve

- Cancellation is a request, not proof that fulfilment stopped or that a parcel was returned.
- `CANCELLATION_PENDING` freezes new assignment and dispatch.
- Physical custody transitions require authenticated, validated, custody-confirmed handovers.
- In-transit executors must reach an approved safe hub; do not force-cancel custody.
- A hub must not release a cancellation-held parcel into a new delivery leg without an authorized disposition.
- Refund approval/provider submission is separate from cancellation disposition and partner compensation.
- Partner payable, driver payout, refund, settlement and reconciliation records must not be conflated or silently rewritten.
- Use transactional guards, idempotency, append-only audit evidence and disposable PostgreSQL CI fixtures for integration tests.
- Do not use production customer records as test fixtures or issue real provider refunds/transfers during tests.

## Audit references

- [Parcel cancellation and partner execution policy](docs/engineering/parcel-cancellation-partner-execution-policy.md)
- [Partner custody execution topology](docs/engineering/partner-custody-execution-topology.md)
- [Financial lifecycle topology](docs/engineering/financial-lifecycle-topology.md)
- [LI-02G-C2 integration stop/return command contract](docs/integrations/li-02g-c2-stop-return-commands.md)

**Current disposition:** Audit findings recorded; implementation deferred behind P0 runtime-error resolution. No implementation task in P1–P4 is marked complete by this TODO.
