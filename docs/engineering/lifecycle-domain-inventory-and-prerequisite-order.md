# Logistic Hub — lifecycle domain inventory and prerequisite ordering

**Status:** Source-derived inventory and candidate dependency map; detailed transition verification is incremental.  
**Schema baseline:** Current `main` Prisma schema, 1 December 2026.  
**Purpose:** Turn the 37 unmodeled status/state enums and 48 owning model fields into separately owned lifecycle graphs, then identify the valid prerequisite-first order between workflows.

## 1. Do not confuse these graph types

The application uses several graph types with different edge semantics:

| Graph | Edge means | Correct analysis |
|---|---|---|
| Source dependency | Imported dependency is needed by a consumer | Topological sort; SCCs indicate import cycles |
| Runtime composition | Middleware/router/worker is registered or started before another runtime action | Ordered sequence and call graph; not automatically a DAG |
| Relational data | A child row references a parent row | Foreign-key graph; self-relations and cycles may be legitimate |
| Aggregate ownership | A module/service is authorized to mutate an aggregate | Ownership matrix and write-path audit |
| Lifecycle | A persisted state may transition to another state | Directed state graph; cycles/retries may be legitimate |
| Workflow prerequisite | A condition must be satisfied before an operation can proceed | Topological sort; a cycle is a design contradiction or missing abstraction |
| Failure propagation | A failed dependency can affect a capability | Impact graph; not execution order |

Never topologically sort a lifecycle state graph merely because it contains statuses. For example, payment retries, offer expiry/reassignment, recovery, reversal and reconciliation can create legitimate return paths. Topological sorting applies to prerequisite graphs, not to every graph in the system.

## 2. Schema inventory

The current Prisma schema contains **41 enums whose names end in `Status` or `State`**. Four are already represented by the documented parcel-booking, ride-booking, driver-assignment and delivery-leg graphs. The remaining **37 enums span 48 model fields**.

A shared enum does not make its fields one aggregate. In particular:
- `PaymentStatus` is used by `ParcelBooking.paymentStatus`, `RideBooking.paymentStatus` and `PaymentAttempt.status`; these are coordinated but distinct state holders.
- `OfferStatus` is used by `DriverOffer.status` and `DeliveryLegOffer.status`; do not merge their ownership or transition rules.
- `PackageAssessmentStatus` is used by parcel and integration quote package records.
- `PlatformRouteRateStatus` is reused by three pricing models with different operational meanings.

### 2.1 Identity, trust and actor eligibility

| Enum | Model fields |
|---|---|
| `UserStatus` | `User.status` |
| `VerificationStatus` | `DriverProfile.verificationStatus`, `Vehicle.verificationStatus`, `HubPoint.operatorVerificationStatus`, `TransportPartner.verificationStatus` |
| `CapabilityApprovalStatus` | `DriverCapabilityGrant.status`, `VehicleServiceCapability.status` |
| `DriverDocumentReviewStatus` | `DriverVerificationDocument.reviewStatus` |
| `VerificationTokenStatus` | `VerificationToken.status` |

### 2.2 Geographic governance and operational-provider configuration

| Enum | Model fields |
|---|---|
| `AdministrativeBoundaryMappingReviewStatus` | `AdministrativeBoundaryStateMapping.reviewStatus`, `AdministrativeBoundaryLgaMapping.reviewStatus` |
| `HubPointStatus` | `HubPoint.status` |
| `HubApplicationStatus` | `HubApplication.status` |
| `PartnerStatus` | `TransportPartner.status` |
| `PartnerAgreementStatus` | `PartnerAgreement.status` |
| `PartnerPublicListingStatus` | `TransportPartnerPublicProfile.status` |
| `PartnerRateCardStatus` | `PartnerRateCard.status` |
| `PartnerHubServiceRateCardStatus` | `PartnerHubServiceRateCard.status` |
| `PlatformRouteRateStatus` | `PlatformRouteRate.status`, `PlatformDriverPayoutRule.status`, `PlatformOperationalTariff.status` |

### 2.3 Quote, offer, custody and operational execution

| Enum | Model fields |
|---|---|
| `PackageAssessmentStatus` | `ParcelBookingPackage.assessmentStatus`, `IntegrationQuotePackage.assessmentStatus` |
| `OfferStatus` | `DriverOffer.status`, `DeliveryLegOffer.status` |
| `ShipmentQuoteStatus` | `ShipmentQuote.status` |
| `PartnerAssignmentStatus` | `PartnerDeliveryAssignment.status` |
| `CustodyHandoverStatus` | `CustodyHandover.status` |
| `DriverAssignmentRecoveryStatus` | `DriverAssignmentRecovery.status` |
| `DriverAssignmentHubRecoveryStatus` | `DriverAssignmentHubRecovery.status` |
| `OperationalCaseStatus` | `OperationalCase.status` |
| `HubIntakeStatus` | `HubIntakeRecord.status` |
| `HubIntakeDispositionStatus` | `HubIntakeDisposition.status` |
| `HubAdditionalOperationStatus` | `HubAdditionalOperation.status` |

### 2.4 Payment, payable and settlement

| Enum | Model fields |
|---|---|
| `PaymentStatus` | `ParcelBooking.paymentStatus`, `RideBooking.paymentStatus`, `PaymentAttempt.status` |
| `SettlementAccountStatus` | `DriverSettlementAccount.status` |
| `PayoutStatus` | `DriverPayout.status` |
| `ManualOperationalSettlementStatus` | `ManualOperationalSettlement.status` |
| `PartnerPayableStatus` | `PartnerPayable.status` |
| `PartnerSettlementBatchStatus` | `PartnerSettlementBatch.status` |

### 2.5 Integration lifecycle

| Enum | Model fields |
|---|---|
| `IntegrationClientStatus` | `IntegrationClient.status` |
| `IntegrationCredentialStatus` | `IntegrationCredential.status` |
| `IntegrationWebhookEndpointStatus` | `IntegrationWebhookEndpoint.status` |
| `IntegrationAgreementStatus` | `IntegrationBillingAgreement.status` |
| `IntegrationQuoteSessionStatus` | `IntegrationQuoteSession.status` |
| `IntegrationQuoteOptionStatus` | `IntegrationQuoteOption.status` |

## 3. Candidate prerequisite-first system order

This is the ordering between workflow families, not a declaration that every individual status transition is already implemented. Edges are conditional: the actual path depends on service type, payment collection model, partner execution and route shape.

| Order | Workflow family | Prerequisite inputs | Produces / enables |
|---:|---|---|---|
| 0 | Identity, verification and authority | User identity; actor role; partner/driver/hub verification; approved capabilities and documents | Authorized actors and eligible operational providers |
| 1 | Geographic and service configuration | Canonical geography; reviewed boundary mappings; operational zone; service availability; approved hub/partner scope | A geographically and operationally eligible service offer |
| 2 | Commercial configuration | Active partner agreement; effective partner/service rate card; platform route/operational tariff where required | Valid, versioned pricing inputs |
| 3 | Package and quote assessment | Service configuration; package measurements/declared facts; commercial inputs; integration agreement when applicable | Assessable shipment/ride quote and selectable options |
| 4 | Quote and offer commitment | Valid quote snapshot; eligible provider/driver; customer/partner acceptance; expiry and version checks | Accepted commercial commitment and fulfilment intent |
| 5 | Collection and payment recognition | Accepted payable amount; approved collection route; provider verification; amount/currency/reference checks | Authoritative payment result and financial recognition |
| 6 | Assignment and dispatch | Accepted booking/quote; service and provider eligibility; payment/collection gate where required; capacity and route readiness | Driver or partner assignment |
| 7 | Pickup, custody and delivery execution | Valid assignment; verification tokens; leg readiness; hub intake/handover authority; custody evidence | Verified custody chain and completed delivery legs |
| 8 | Exceptions, recovery and case resolution | Failed/expired handover, unavailable recipient, route disruption or operational incident | Controlled recovery, reassignment, escalation or closure |
| 9 | Financial obligations and settlement | Qualifying completed work; earning rules; approved adjustments; payable validation | Driver/partner payable, approved settlement batch and reconciliation |
| 10 | Payout and post-settlement reconciliation | Eligible payable; active verified settlement destination; provider capability; idempotency and reconciliation controls | Provider-confirmed payout or durable exception/reversal |

### Conditional branches that must remain explicit

- Parcel and ride payment gates are not interchangeable. The accepted collection model determines whether assignment waits for platform payment, partner collection evidence or another approved mechanism.
- Parcel corridor tariffs are not a universal prerequisite for geographic-zone activation. Preserve the GEO-09 distinction: parcel zone activation requires boundary, availability and readiness; non-parcel activation additionally requires effective non-parcel pricing.
- A quote is not a booking, a booking is not a delivery leg, an assignment is not custody, and payment success is not proof of delivery.
- A non-final leg completing does not necessarily complete its parent booking. Final recipient confirmation and remaining-leg state determine parent completion.
- Payment reversal, refund review and late provider capture are separate branches. A late successful capture after cancellation must not reopen a cancelled booking.
- Partner payable, driver payable, manual operational settlement, partner settlement batch and payout are distinct financial aggregates. Do not infer one from another.
- Integration client authorization, billing agreement, quote session, quote option and webhook delivery have separate lifecycles. A valid API credential is not buyer consent to an incremental charge.

## 4. Recommended graph decomposition and build order

Do not build one 48-field state machine. Build independently typed graphs, then connect them with explicit workflow prerequisite/event edges:

1. **Financial collection graph:** `PaymentAttempt.status`, `ParcelBooking.paymentStatus`, `RideBooking.paymentStatus`; include provider event ordering, duplicate delivery, reversal, cancellation race, refund review and reconciliation.
2. **Driver and partner offer graph:** `DriverOffer.status`, `DeliveryLegOffer.status`, `ShipmentQuote.status`, `PartnerDeliveryAssignment.status`; model quote versioning, expiry, acceptance and reassignment without conflating offer and assignment.
3. **Custody and recovery graph:** `CustodyHandover.status`, `HubIntakeRecord.status`, `HubIntakeDisposition.status`, both assignment recovery fields, and the delivery-leg lifecycle; include parent-booking completion semantics.
4. **Financial obligation graph:** `PartnerPayable.status`, `PartnerSettlementBatch.status`, `ManualOperationalSettlement.status`, `DriverPayout.status`, `DriverSettlementAccount.status`; define earned, approved, batched, reconciled, processing, paid, failed and reversed boundaries per aggregate.
5. **Integration graph:** client, credential, agreement, quote session, quote option, package assessment and webhook endpoint; connect external events to domain commands without letting adapter status become booking status.
6. **Governance/configuration graph:** user, verification, capability, document, partner, hub, agreement, rate-card, tariff and boundary-review lifecycles; connect these as eligibility/prerequisite facts rather than embedding them inside booking state machines.
7. **Operational exception graph:** operational case, hub additional operation, recovery and reconciliation; model resolution authority, evidence and closure separately from the workflow that raised the exception.

For each graph, record:
- Aggregate/model and exact status field.
- Owning bounded context and write repository/service.
- Allowed transition table, including initial-state creation.
- Actor/authorization predicate.
- Conditional compare-and-set predicate and concurrency/lock order.
- Transaction boundary and related state writes.
- Emitted domain/audit/outbox event and aggregate scope.
- Worker/provider consumer and retry/idempotency behavior.
- Positive, negative, replay and PostgreSQL concurrency assertions.
- Source path/line evidence and confidence classification.

## 5. Evidence standard and analyzer requirements

The current analyzer inventories enum fields and extracts literal Prisma status writes. Treat its evidence categories carefully:

- **Exact literal write:** source contains a literal `where.<field>` and `data.<field>` pair for the same delegate.
- **Dynamic write:** source contains a known literal prior state but assigns a computed next state.
- **Initial write:** a create operation initializes the field.
- **Unresolved write:** the write exists but the previous or next state cannot be established statically.
- **Co-occurrence:** state names appear in the same source/test file; this is only a search hint, not transition proof.

The analyzer's transaction, event, audit and guard indicators are currently file-level signals. They must not be presented as proof that the relevant action is in the same transaction or that the event describes the same aggregate. The next analyzer improvement should trace the smallest relevant call/transaction scope and associate event writes with explicit aggregate type and aggregate ID.

For topological sorting, only build edges from verified prerequisites. Keep source imports, model relations, runtime registration, lifecycle transitions and operational prerequisites in separate graph namespaces. Report strongly connected components for lifecycle graphs; sort prerequisite graphs and fail the invariant gate on prerequisite cycles.

## 6. Immediate implementation sequence

1. Regenerate the current lifecycle artifact from the latest main SHA; do not rely on the earlier 27-edge/14-initial/34-unresolved snapshot after payment and custody changes.
2. Complete the financial collection graph first, using the current payment webhook ordering and late-capture safeguards as source evidence.
3. Add field-specific transition verification for driver/partner offers and shipment quotes.
4. Trace custody, hub intake, partner assignment and recovery transitions, including parcel-specific PostgreSQL race tests.
5. Add payable, settlement-batch and payout graphs only after their earning and reconciliation semantics are mapped.
6. Add the integration and governance/configuration graphs.
7. Promote only manually reviewed invariants into CI; keep the rest diagnostic until evidence is strong enough.

## 7. Safety and scope

This inventory is static and source/schema-derived. It does not certify production configuration, payment-provider eligibility, database contents, service-zone activation, live settlement, or operational readiness. It makes no database writes, provider calls, migrations, feature-flag changes or permission changes.

The ordering above is a reviewable system hypothesis. Every edge must be supported by source, policy and tests before it becomes an enforced prerequisite.
