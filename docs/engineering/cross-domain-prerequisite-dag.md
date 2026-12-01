# Cross-domain prerequisite DAG — Logistic Hub

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Purpose:** One source-backed, conditional prerequisite map across identity, geography, commercial configuration, quote, execution, custody and settlement  
**Status:** Candidate DAGs reconciled from current source; path-specific payment/assignment gaps identified  
**Mode:** Read-only audit; documentation only

## 1. Graph rules

This document models prerequisites, not every status transition.

- An edge `A → B` means A must be true before B can safely occur.
- A topological order is valid only for an acyclic prerequisite graph.
- Retry, re-quote, cancellation, rejection, expiry, reassignment, custody recovery and refund are lifecycle branches. They are represented as separate state machines, not forced into the happy-path DAG.
- A global prerequisite can be conditional by route mode, service type, executor type or ownership model. Conditional edges must retain their condition.
- A missing prerequisite path is not a cycle automatically; it may mean no node is eligible to start. A true cycle means two or more operations depend on one another with no valid bootstrap edge.

The backend has multiple route and payment paths. A single linear order such as “quote → pay → assign” is not correct for every booking type.

## 2. Platform configuration DAG

The platform's operational configuration must be ready before customer-specific quotes or dispatch:

```mermaid
flowchart TD
  A[Canonical State/LGA dataset and mapping] --> B[Coordinate resolves to one State/LGA]
  B --> C[Service-zone identity and geometry]
  C --> D[Boundary containment and overlap checks]
  D --> E[Active State/country and service availability]
  E --> F[Service zone active]
  F --> G[Directed route availability]
  G --> H[Matching effective route tariff]
  F --> I[Eligible active hubs]
  F --> J[Driver coverage and location eligibility]
  K[Verified active partner] --> L[Eligible OWNER membership]
  L --> M[Active partner agreement and beneficiary identity]
  M --> N[Published rate card and active directed rates]
  I --> O[HUB_ASSISTED route readiness]
  H --> P[LOCAL_DIRECT quote readiness]
  N --> Q[END_TO_END quote readiness]
  O --> R[Route-mode assessment]
  P --> R
  Q --> R
```

Important conditions:
- Parcel service-zone activation requires valid geography, boundary containment, effective availability and overlap safety; it does not require a corridor tariff.
- A particular parcel corridor still needs explicit directed route availability and an effective tariff for a local-direct quote.
- Hub-assisted route readiness requires eligible hubs, but hub activation is not a substitute for per-leg operational tariffs.
- End-to-end route readiness requires a verified partner, active agreement and matching partner rate.
- Driver coverage is separate from service-zone activation and route pricing.
- The canonical administrative boundary is not the operational service-zone polygon.

## 3. Actor eligibility DAGs

### 3.1 Driver branch

```mermaid
flowchart TD
  U[Active, email-verified user] --> P[Driver profile]
  P --> V[Admin profile verification and KYC tier]
  V --> W[Vehicle verification]
  W --> C[Approved driver and vehicle capabilities]
  C --> Z[Enabled service-zone coverage]
  Z --> A[Online/available and fresh location]
  A --> E[Dispatch eligibility for requested service]
```

Dispatch eligibility is conditional:
- STRICT production mode requires FULL KYC and applicable approved identity/licence/registration documents.
- TEST_LIMITED in TEST mode is parcel local-dispatch only; it does not authorize rides or driver payout record creation.
- Service-zone coverage, vehicle capability, location freshness, pickup radius and active-assignment checks are evaluated at dispatch time.
- `isAvailable` alone is not proof of eligibility for a particular offer.

### 3.2 Partner branch

```mermaid
flowchart TD
  P[Partner record] --> M[Eligible active OWNER membership]
  M --> V[Partner active and verified]
  V --> B[Verified beneficiary identity]
  B --> A[Active PartnerAgreement]
  A --> R[Published PartnerRateCard and rates]
  R --> X[Partner route eligibility]
  M --> O[Active partner operator membership]
  X --> D[Partner assignment]
  O --> D
```

Partner verification, owner membership, agreement activation, beneficiary identity, rate-card publication and operator membership are separate gates. Public directory approval is a separate visibility workflow and is not required for every partner execution path.

### 3.3 Hub branch

```mermaid
flowchart TD
  Z[Active service zone] --> H[Hub point inside zone]
  P[Active verified partner, if partner-owned] --> H
  O[Active verified MANAGER] --> H
  H --> D[Operational details, hours, accepted types and capacity]
  D --> A[Hub ACTIVE]
  A --> R[Hub-assisted route eligibility]
```

Hub application approval creates a PENDING hub and manager membership. It does not activate the hub.

## 4. Commercial quote DAG

```mermaid
flowchart TD
  A[Resolved endpoint zones] --> B[Route mode]
  C[Complete package facts and measurements] --> D[Rate match]
  B --> D
  E[Active route tariff OR operational tariff OR partner rate] --> D
  D --> F[Platform fee and internal allocation]
  F --> G[Immutable route, package and price snapshot]
  G --> H[Quote offered]
  H --> I[Customer/admin accepts quote]
  I --> J[Revalidate route and commercial snapshots]
  J --> K[Accepted quote and booking pricing snapshot]
  K --> L[Delivery-leg plan materialized]
  L --> M[Per-leg execution readiness]
```

Source-specific pricing:
- LOCAL_DIRECT: `PlatformRouteRate`.
- HUB_ASSISTED: `PlatformOperationalTariff` for leg/handling charges, with separate internal driver payout rules where applicable.
- END_TO_END: partner agreement/rate card/rate, with separate platform charge.
- ADMIN_OPERATIONAL_TRIP: admin-defined per-leg execution/payee plan.
- Rides and legacy parcel negotiation retain `PricingRule` compatibility paths.
- Integrations use `IntegrationQuoteSession/Option`, bound to billing-agreement version and external reference.

Quote acceptance is not executor authorization. Route, package, tariff/rate, partner agreement and operational snapshots are revalidated at acceptance and later execution boundaries.

## 5. Path-specific payment and assignment order

### 5.1 Customer LOCAL_DIRECT parcel

```mermaid
flowchart TD
  Q[Quote accepted] --> L[One LOCAL_PICKUP leg]
  L --> O[DriverOffer / DeliveryLegOffer]
  O --> A[DriverAssignment AWAITING_PAYMENT]
  A --> P[Customer payment initialization]
  P --> S[Verified payment success]
  S --> X[Assignment ACCEPTED and execution]
```

Payment initialization is assignment-backed. The assignment acceptance path creates the payment window; verified provider success advances the assignment.

### 5.2 Customer HUB_ASSISTED parcel

The accepted quote creates a multi-leg plan. The first local-driver leg can create a DriverAssignment and payment window. Once customer payment succeeds, partner-executed interstate legs can be assigned under the paid booking and active agreement. Each subsequent leg is activated only after its previous custody prerequisite is met.

### 5.3 Customer END_TO_END partner parcel — blocked bootstrap

Current source conditions:

- Quote acceptance sets the booking to `AWAITING_PARTNER_ASSIGNMENT` and creates one ready `INTERSTATE_TRANSPORT` leg.
- Partner assignment creation requires `paymentStatus = SUCCEEDED`.
- Payment initialization requires booking status `AWAITING_PAYMENT` and either a DriverAssignment or an `ADMIN_OPERATIONAL_TRIP` quote.
- The END_TO_END plan has no local-driver leg, so it cannot create the DriverAssignment needed by the current payment initializer.
- No customer-owned external payment attestation path exists in the inspected source.

```mermaid
flowchart TD
  Q[END_TO_END quote accepted] --> L[INTERSTATE_TRANSPORT leg ready]
  L --> P[Partner assignment requires payment SUCCEEDED]
  P --> X[Cannot start until paid]
  Q --> I[Payment initializer]
  I --> J[Requires AWAITING_PAYMENT plus DriverAssignment or ADMIN_OPERATIONAL_TRIP]
  J --> Y[No qualifying DriverAssignment or admin operational quote]
  Y --> Z[No payment attempt can start]
  Z --> P
```

This is a missing bootstrap path: neither payment nor partner assignment can start for the ordinary customer-owned end-to-end route. The integration path is different because external payment attestation is validated before integration shipment creation, setting payment status to SUCCEEDED.

Do not patch this by merely loosening a status check. Decide the commercial cash-flow and accounting model first:
1. Customer pays after quote acceptance and before partner assignment; or
2. A pre-payment partner reservation is created with an explicit expiry/release lifecycle.

Either option needs an explicit partner allocation/settlement snapshot and ledger treatment. Partner payable creation currently occurs after custody completion.

### 5.4 Admin operational trip

An accepted `ADMIN_OPERATIONAL_TRIP` quote sets booking status to `AWAITING_PAYMENT`. The payment initializer explicitly permits this quote source without a DriverAssignment. The accepted plan contains per-leg partner or platform-managed-driver obligations; manual operational driver settlement is created for qualifying driver legs.

### 5.5 Integration shipment

```mermaid
flowchart TD
  A[Active integration client and billing agreement] --> Q[Integration quote session]
  Q --> S[Option selected]
  S --> P[External payment attestation verified]
  P --> B[Integration-owned booking created as paid]
  B --> L[Delivery legs materialized]
  L --> F[Packing evidence frozen]
  F --> D[Dispatch explicitly authorized]
  D --> X[Partner or driver execution]
```

Integration quote option selection does not create a shipment. Shipment creation validates the external payment attestation and creates a paid integration booking. Packing evidence and dispatch authorization are further prerequisites.

### 5.6 Ride

Ride matching creates a booking-scoped DriverOffer. Passenger acceptance creates a DriverAssignment in `AWAITING_PAYMENT`; verified payment advances the assignment to `ACCEPTED`. Rides use their own booking lifecycle and PricingRule/fare-negotiation path; they do not use delivery legs or DeliveryLegOffer.

## 6. Execution and custody DAG

After a valid assignment or partner assignment exists:

```mermaid
flowchart TD
  A[Accepted quote and delivery-leg plan] --> R[Execution readiness]
  R --> S[Immutable executor snapshot or eligible driver/partner]
  S --> D[Driver/partner assignment]
  D --> P[Required payment or prior external authorization]
  P --> X[Execution start]
  X --> C[Pickup/custody evidence]
  C --> T[Transit]
  T --> H[Receiving-party custody confirmation]
  H --> L[Delivery leg completed]
  L --> N[Next leg prerequisites, or final booking completion]
```

The order of payment and assignment differs by path, as shown above. Do not use this simplified graph to override the route-specific payment contract.

Custody confirmation can create:
- DriverPayout completion-linked records (whose relationship to collection-time Paystack driver subaccount splits still needs a business-model decision);
- PartnerPayable after partner completion;
- next-leg activation; and
- final booking completion.

Driver-to-driver recovery and driver-to-hub recovery are separate evidence-driven branches, not ordinary forward edges.

## 7. Financial obligation and settlement DAG

| Rank | Trigger | Financial record / next gate |
|---:|---|---|
| 0 | Verified Paystack collection | PaymentAttempt success and payment journal |
| 1 | Driver/partner execution completion | DriverPayout tracking record or PartnerPayable |
| 2 | Partner payable approval | Approved payable |
| 3 | Partner batch assembly and approval | Settlement batch |
| 4 | External payment evidence recorded and matched | Reconciled partner batch/payables and journal |
| 5 | Manual operational driver settlement recorded | Manual settlement and operational clearing journal |
| 6 | Provider-confirmed refund | Refund request processed and refund journal |
| 7 | Periodic reconciliation | Source-to-ledger/provider/bank variance resolution |

This sequence is not a claim that every DriverPayout has a verified transfer path. The current DriverPayout meaning and collection-time split semantics remain unresolved. Partner batch reconciliation and manual operational settlement are administrator-recorded external payment evidence, not application-initiated transfers.

## 8. Cross-domain exception graphs

These are not part of the happy-path DAG:
- quote expiry, rejection and supersession;
- payment attempt timeout and provider reconciliation;
- cancellation before/after payment;
- refund review, provider submission, ambiguous timeout and reconciliation;
- assignment payment expiry;
- driver eligibility change and operational hold;
- failed custody handover;
- driver-to-driver recovery;
- driver-to-hub intake, disposition and continuation;
- partner failure/cancellation (enum states need confirmed writers);
- partner settlement variance/dispute;
- support ticket escalation to operational case;
- outbox retry/dead-letter and integration webhook retry/dead-letter.

Each must have its own allowed transitions, actors, idempotency keys, transaction boundary and recovery owner.

## 9. Current topological order and blockers

A valid high-level setup order for ordinary customer parcel operations is:

1. User identity and required actor verification.
2. Canonical administrative boundary identity and operational service-zone mapping.
3. Service-zone geometry, containment, overlap and effective service availability.
4. Hub activation where HUB_ASSISTED routes require hubs.
5. Directed route availability and applicable customer tariff/rate.
6. Package facts and measurements.
7. Driver/partner executor eligibility and relevant capabilities/agreements.
8. Route-mode assessment and quote snapshot.
9. Quote acceptance and delivery-leg plan.
10. Per-leg readiness and executor selection.
11. Path-specific assignment/payment bootstrap.
12. Custody confirmation and delivery completion.
13. Financial obligation, approval, external settlement evidence and reconciliation.

This order is conditional, not a universal linear workflow. For example, a customer local-driver assignment precedes payment, while integration external payment attestation precedes booking creation. END_TO_END customer partner route currently has no valid payment bootstrap and is blocked at step 11.

## 10. Engineering implications

1. Keep code import, relational, runtime, ownership, lifecycle, prerequisite and failure-propagation graphs separate.
2. Use Kahn's topological sort only on the prerequisite DAG; use SCC analysis for lifecycle cycles and architecture-group coupling.
3. Treat each conditional path as its own DAG or subgraph; do not erase route-mode/payment differences for a single attractive diagram.
4. Add a source-to-transition evidence matrix for each edge: model field, writer, guard, transaction, event, worker and adversarial test.
5. Fix the END_TO_END payment bootstrap before advertising the customer-owned partner route as operational.
6. Fix the route-aware cancellation/assignment orphan path and decide paid-cancellation execution policy.
7. Start or explicitly retire the dormant driver eligibility alert worker.
8. Keep docs/README as an index; detailed source audits and policy evidence remain separately versioned.

## 11. Verification boundary

This is a static source-derived prerequisite model. It did not execute a complete customer/partner/integration booking, query production data, initiate Paystack transactions, invoke external transfers or run the test suite. The END_TO_END payment bootstrap is inferred from mutually exclusive service guards and route/assignment creation behavior; it should be confirmed with focused service tests before implementation.
