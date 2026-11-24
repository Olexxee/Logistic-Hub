# SFW-06 — End-to-end operational acceptance audit

**Status:** Source audit completed; staging acceptance remains open. Customer-funded execution is intentionally bounded at `AWAITING_PAYMENT` while payment initialization is disabled. No staging acceptance is claimed.  
**Audited baseline:** backend `main` at merge commit `484a0d2e0e4c769e1588e8a40e4fa802f61c35a4`; frontend `main` at merge commit `7c107e784972e909f3e29654fc4ebaafd7b07d23`.  
**Depends on:** SFW-05 backend PR #222 and frontend PR #92, both merged.

## 1. Audit conclusion

The backend has substantial isolated service, route, authorization, transaction, idempotency and PostgreSQL regression coverage for delivery execution. That coverage is not equivalent to a complete role-separated journey executed against a deployed staging environment.

SFW-06 therefore starts with an evidence-driven acceptance pass. Do not add a new orchestration layer or mark the journey complete merely because each service has tests.

## 2. Existing automated evidence

| Journey slice | Existing coverage | What it establishes | What it does not establish |
|---|---|---|---|
| Quote acceptance and persisted plan | `test/customer-quote-lifecycle-hardening.test.js`, `test/customer-quote-route-revalidation.test.js`, `test/customer-hub-assisted-operational-quotes.test.js` | Quote replay, stale commercial snapshots and persisted delivery-plan behavior | Live customer browser journey and deployed database configuration |
| Local driver dispatch | `test/delivery-leg-dispatch.test.js`, `test/driver-dispatch-eligibility.test.js`, `test/delivery-leg-dispatch.routes.test.js` | Eligible-driver matching, role/delegation boundaries, offers, fare/assignment paths and driver eligibility | Real driver device/session, live location freshness and staging role setup |
| Pickup, transit and delivery completion | `test/delivery-legs.test.js`, `test/delivery-leg-dispatch.test.js` | Pickup verification, transit transitions, sequential leg activation and verified recipient handover completion | End-to-end email/SMS/notification delivery and real recipient verification |
| Interstate and hub custody | `test/delivery-plan.test.js`, `test/custody.service.test.js`, `test/assignment-custody-recovery.test.js` | Hub topology, package-attributed intake, custody handovers, recovery gates and continuation-leg controls | Real hub operator workflow with deployed memberships, devices and physical parcel evidence |
| Contracted partner execution | `test/partner-execution.service.test.js`, `test/partner-execution.admin.routes.test.js`, `test/end-to-end-partner-rate-assessment.service.test.js`, `test/end-to-end-partner-rate-parity.test.js` | Contracted quote/assignment controls, membership restrictions, partner start and pricing parity | A full deployed partner-to-hub-to-recipient journey |
| Support and operational cases | `test/operational-cases.service.test.js`, `test/operational-audit.test.js`, `test/support*` | Case lifecycle, assignment eligibility, transactional audit behavior | Actual SUPPORT role access and cross-role case resolution in staging |
| Refund and financial boundaries | `test/finance-refund-workflow.test.js`, `test/finance-audit.test.js`, `test/partner-settlement.service.test.js`, `test/partner-earning-assessments.service.test.js` | Refund review gates, ambiguous provider reconciliation, payable assessment and settlement calculations | Live provider refund, external payout, bank settlement or production reconciliation |

## 3. Required staging scenarios

### SFW-06A — Local direct customer delivery

**Current accepted boundary while payment initialization is disabled:** quote acceptance and driver reservation may be tested, but customer-funded execution must stop at `AWAITING_PAYMENT`. This is an intentional financial control, not a test defect.

1. Register/verify a sender and create a booking using two verified Nigerian places.
2. Request a quote, confirm the returned amount and accept it once.
3. Confirm the booking and persisted single-leg route match the accepted quote snapshot.
4. Verify that quote acceptance alone does not authorize dispatch or execution.
5. If the fixed-payout driver-offer path is exercised, verify eligible-driver matching and acceptance produce an assignment in `AWAITING_PAYMENT`, with the booking in `AWAITING_PAYMENT`, `paymentRequired: true` and the configured 15-minute payment expiry.
6. Verify pickup, trip-start, location/tracking and delivery-verification operations remain unavailable while payment is unpaid. Confirm no execution status advances and no payout is created.
7. Verify the sender and authorized operators see the correct awaiting-payment state; do not represent the parcel as released, picked up or in transit.

**Not accepted in this scope:** a fabricated `SUCCEEDED` payment status, direct database mutation to simulate payment, a mocked provider callback presented as real payment, or manual bypass of assignment execution guards. Full pickup-to-recipient acceptance requires a separately approved staging payment integration and provider-confirmed test payment.

### SFW-06B — Interstate multi-leg and hub custody

1. Create a cross-state quote with complete service-zone, directed corridor, hub topology and pricing coverage.
2. Confirm ordered pickup, trunk/interstate and final-mile legs are persisted from the accepted quote snapshot.
3. Confirm quote acceptance does not itself release any leg for execution.
4. While payment initialization remains disabled, verify customer-funded execution is blocked at the applicable payment gate. Do not simulate payment or proceed with custody mutations.
5. After a separately approved, provider-confirmed staging payment path exists, confirm each leg remains blocked until its predecessor and execution-readiness requirements are satisfied.
4. Verify origin hub intake records explicit package decisions and the correct custodian.
5. Verify hub release/receipt requires the authorized counterparties and records immutable custody evidence.
6. Verify intermediate-leg completion activates only the next eligible leg; it must not complete the booking early.
7. Verify destination hub intake and final-mile execution, ending only on verified recipient handover.
8. Exercise a failed handover/recovery path without silently assigning a replacement or releasing custody.

### SFW-06C — Contracted partner route

1. Confirm the selected partner and rate are covered by an active, versioned agreement.
2. Confirm partner assignment is blocked before the required payment/release state. With payment initialization disabled, stop at this boundary for customer-funded shipments; do not create a paid fixture or force the partner assignment.
3. Confirm only active, eligible partner members can accept and start their own assignment.
4. Confirm the accepted contracted amount is the amount used for the partner assignment and earning/payable assessment.
5. Confirm handover to the next executor or recipient follows the route's custody contract.
6. Confirm retries are idempotent and a suspended partner/member cannot execute.

### SFW-06D — Support, refund and financial controls

1. Create an operational case from a real staging journey and verify SUPPORT/Admin role boundaries, triage, assignment, resolution summary and audit trail.
2. Verify refund requests are ownership-checked, capped by captured balance and idempotent.
3. Verify review/rejection behavior without provider submission.
4. Verify ambiguous provider outcomes remain locked for reconciliation; do not blindly resubmit.
5. Verify partner payable and settlement evidence is internal accounting only.
6. Confirm payment initialization and external payout remain disabled. Refund provider submission remains separately gated.

## 4. Release blockers and non-goals

- SFW-05 stale-quote and replacement-quote behavior must be exercised against deployed backend and frontend builds.
- Google Maps provider configuration, server-side key restrictions and location/service-zone coverage must be verified before relying on live place selection.
- Payment initialization is disabled by design. SFW-06 cannot claim full customer pickup-to-delivery acceptance under this gate. The local-direct acceptance boundary is quote acceptance plus optional driver reservation ending at `AWAITING_PAYMENT`; interstate custody and customer-funded partner execution remain payment-blocked. Do not change this as part of SFW-06.
- Refund provider submission is independently gated. Do not enable it as part of acceptance.
- HAT-DSP-01–06 automatic executor selection, dispatch orchestration, expiry/retry/reassignment and exception management are not delivered by this acceptance plan.
- CI, unit tests and service tests are not staging evidence.

## 5. Evidence required to close SFW-06

For each scenario record:
- deployed backend and frontend commit SHAs;
- environment and database identity (never credentials);
- actor role and test account identifier (redacted in shared evidence);
- booking/quote/leg references;
- request/response or audit-event references with secrets and personal data redacted;
- expected versus observed state transitions;
- pass/fail, defect link and retest result.

SFW-06 may report only the pre-payment boundary as verified while payment remains disabled. It must not be marked fully end-to-end accepted until the payment-dependent execution journeys are exercised using a separately approved, provider-confirmed staging payment integration. Any exclusions must be explicit and approved. SFW-07 remains a separate staging/release gate.
