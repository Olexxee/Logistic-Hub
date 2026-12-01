# Prisma model ownership — initial findings

**Audit date:** 1 December 2026  
**Analyzed branch:** engineering/model-ownership-topology  
**Analyzed source commit:** 120d8b9627041ca68dfcec0bbb6edd441d77c785  
**Report:** GitHub Actions Application topology artifact  
**Disposition:** Read-only architecture findings; no ownership decisions or refactors approved here.

## 1. Measured inventory

| Measure | Result |
|---|---:|
| Prisma models | 104 |
| JavaScript source files scanned | 371 |
| Detected model delegate usage groups | 892 |
| Models with a repository-module candidate | 69 |
| Models with no repository candidate detected | 35 |
| Models accessed by multiple repository modules | 31 |
| Models written by multiple repository modules | 15 |
| Models written by multiple non-repository modules | 21 |
| Delegate usages outside repository files | 526 |
| Reads outside repository files | 334 |
| Writes outside repository files | 192 |
| Route-level delegate usages | 26 |
| Route-level writes | 14 |
| Service-level delegate usages | 461 |
| Service-level writes | 158 |
| Worker-level delegate usages | 23 |
| Worker-level writes | 15 |
| Controller-level delegate usages | 1 |
| Raw SQL source files | 18 |
| Files invoking Prisma transactions | 61 |

These are static delegate-call observations. They are not counts of SQL statements, database rows, production writes or approved ownership.

## 2. High-confidence route-layer findings

The analyzer identified direct Prisma access in route files. The source was inspected to confirm the following examples.

### Authentication routes

File: src/modules/auth/auth.routes.js

The route module contains direct reads/writes for User, AuthActionToken and AuthSession, including account creation, token issuance/consumption, password updates and session revocation (source lines 115–380).

This is authentication business logic and persistence orchestration in the route layer. It should be reviewed for extraction into application services and repositories while preserving transaction atomicity, token single-use guarantees, session revocation and rate-limit behavior.

### Manual operational settlement routes

File: src/modules/partner-pricing/manual-operational-settlements.admin.routes.js

The route module directly reads/writes DeliveryLeg, ManualOperationalSettlement, LedgerAccount, LedgerEntry, BookingEvent and OperationalAuditEvent (source lines 34–134).

This is the highest-risk route-layer finding because it includes financial ledger posting and operational state transitions. Do not refactor it as a cosmetic cleanup. First document journal balancing, idempotency, payment-reference uniqueness, settlement eligibility, audit evidence and transaction invariants. Then move the use case behind a service/repository boundary with the same atomic transaction guarantees.

### Partner pricing routes

File: src/modules/partner-pricing/partner-pricing.routes.js

The route module directly accesses ParcelBooking and ShipmentQuote, including booking lookup/locking and quote mutation/creation (source lines 116–192).

Review the quote lifecycle and booking lock as one application use case. The route should delegate to a service; persistence and locking rules should be encapsulated in the appropriate repository boundary.

### Driver routes

File: src/modules/drivers/drivers.routes.js

One direct User read was detected. Review whether it belongs behind the existing user/driver service contract.

## 3. Cross-module write candidates

The models below show write paths across multiple modules. These are the first candidates for explicit aggregate ownership decisions.

| Model | Repository write modules | Non-repository write modules | Review focus |
|---|---|---|---|
| ParcelBooking | assignments, cancellations, parcels, payments | custody, delivery-legs, dispatch, integrations, parcels, partner-execution, partner-pricing, shared/jobs | Booking lifecycle and booking-to-leg boundaries |
| DriverProfile | assignments, cancellations | custody, delivery-legs, dispatch, drivers, rides, shared/jobs | Driver identity/profile ownership versus operational eligibility |
| DeliveryLeg | assignments, custody, payments | custody, delivery-legs, dispatch, execution-readiness, integrations, partner-execution, partner-pricing, shared/jobs | Leg lifecycle, custody and dispatch authority |
| RideBooking | assignments, cancellations, payments, rides | rides, shared/jobs | Ride lifecycle and assignment transitions |
| DriverAssignment | assignments, cancellations, payments | custody, delivery-legs, dispatch, rides, shared/jobs | Assignment state and cross-service orchestration |
| LedgerEntry | payments | partner-pricing, partner-settlement | Ledger write authority and journal balancing |
| PartnerPayable | none detected | custody, partner-settlement | Payable lifecycle and repository ownership |
| BookingEvent | assignments, cancellations, delivery-legs, finance, parcels, payments, rides | custody, delivery-legs, dispatch, integrations, parcels, partner-execution, partner-pricing, rides, shared/jobs | Append-only event contract and event ownership |
| OperationalAuditEvent | many modules | many modules | Shared append-only audit writer contract |
| Notification | none detected | notifications, shared/jobs | Notification ownership and worker delivery boundary |

A multi-writer model is not automatically wrong. Append-only audit/event models and explicit workflow orchestration can legitimately have multiple producers. Mutable aggregate roots such as ParcelBooking, DriverProfile, DeliveryLeg and LedgerEntry need much stricter write ownership.

## 4. Important interpretation

- The 35 models without a detected repository candidate are not necessarily unused or unowned. Some are accessed through services, raw SQL, generic helpers or patterns outside the analyzer's detection scope.
- Service-level database access is widespread. The current service layer contains 158 detected writes outside repository files. The target architecture must explicitly decide which operations are allowed to remain service-local and which must move into repositories.
- Worker writes may be legitimate when the worker is an application orchestrator, but workers should not silently bypass aggregate ownership.
- Shared audit/event models need dedicated append-only APIs or typed ports rather than arbitrary cross-module writes.
- Transaction boundaries must be preserved when extracting operations. Moving statements without preserving the same transaction client, idempotency checks and lock conditions is not an acceptable refactor.

## 5. Recommended remediation order

1. **Financial integrity:** manually audit the manual operational settlement route and ledger posting invariants. No financial behavior change until its current guarantees are captured in tests.
2. **Authentication integrity:** extract account/token/session use cases from auth.routes.js without changing single-use tokens, session revocation or transaction semantics.
3. **Booking and quote integrity:** move quote/booking locking logic from partner-pricing.routes.js behind the appropriate service/repository contracts.
4. **Aggregate write ownership:** establish authoritative writers for ParcelBooking, DeliveryLeg, DriverProfile, RideBooking and DriverAssignment.
5. **Shared append-only models:** define dedicated writers for BookingEvent and OperationalAuditEvent; define Notification and Outbox responsibilities.
6. **Architecture enforcement:** after owners and contracts are approved, add tests/lint rules preventing route-layer Prisma calls and unauthorized cross-module writes.

## 6. Safety boundary

This audit is source-derived and read-only. It does not connect to production, change data, permissions, migrations, financial flows or route behavior. Findings must be reviewed against service contracts, transaction boundaries, tests and product policies before implementation.
