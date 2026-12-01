# Workflow topology — initial findings

**Audit date:** 1 December 2026  
**Analyzed branch:** engineering/workflow-topology  
**Analyzed source commit:** bce6778fbeabcb788ddcce9946062daaf9cc6ce2  
**Report:** GitHub Actions Application topology artifact  
**Disposition:** Policy-derived diagnostic graphs; no runtime transition enforcement changed.

## 1. Measured graph inventory

| Workflow graph | Transitions/edges | Coverage |
|---|---:|---|
| Parcel booking | 18 | Documented transition table |
| Ride booking | 11 | Documented happy path |
| Driver assignment | 5 | Documented ordered path |
| Delivery leg | 6 | Documented direct and multi-leg path |
| Parcel zone activation prerequisites | 6 | Conditional prerequisite DAG |
| Non-parcel zone activation prerequisites | 7 | Conditional prerequisite DAG |

## 2. Parcel booking state machine

The graph contains one strongly connected component:

- MATCHING
- AWAITING_CUSTOMER_ACCEPTANCE

This is expected. A sender may decline or allow a fare offer to expire, returning the booking to matching. The component is a legitimate retry loop, not a defect.

Two table rows use policy selectors rather than concrete persisted states:
- ELIGIBLE_PRE_PICKUP_STATE
- ELIGIBLE_NONTERMINAL_STATE

The external integration entry is represented as EXTERNAL_INTEGRATION_QUOTE_VERIFIED and is classified as an entry condition, not a persisted booking status. These distinctions are preserved in the report.

## 3. Separate lifecycles

The graph deliberately keeps these state spaces distinct:

- Parcel booking — customer-level shipment lifecycle.
- Ride booking — passenger trip lifecycle.
- Driver assignment — driver reservation and execution lifecycle.
- Delivery leg — independently tracked segment of a parcel journey.

The delivery-leg graph includes the sequential handover/activation transition PLANNED -> READY_FOR_ASSIGNMENT. It does not imply that per-leg partner assignment, hub custody scans or partner settlement are fully implemented.

## 4. Service-zone activation DAGs

Both prerequisite graphs are acyclic.

Parcel activation has six dependency edges and does not contain NON_PARCEL_PRICING_CONFIGURED. This preserves the GEO-09 rule that parcel corridor tariffs are not a universal geographic activation prerequisite.

Non-parcel activation adds one pricing prerequisite edge. The readiness recheck is transactional, and the active status plus immutable audit event commit together.

## 5. What is not yet modelled

These remain separate workflow graphs for later implementation:

- Payment attempt and provider settlement.
- Cancellation request and decision.
- Refund request, approval, provider submission and reconciliation.
- Dispute/support case.
- Hub custody and inter-leg handover.
- Partner assignment and partner settlement.
- Integration quote, external collection attestation and webhook delivery.
- Outbox job lifecycle and worker retry/dead-letter handling.
- Service availability windows and provider capacity.

## 6. Next verification

For each documented transition, compare:
1. Prisma enum/status and database constraints.
2. Service method and conditional update/CAS guard.
3. Actor authorization and route exposure.
4. Transaction boundary and idempotency.
5. Booking/audit/outbox event.
6. Automated positive and adversarial tests.

The current graph is a policy map, not proof of runtime conformance or production availability.
