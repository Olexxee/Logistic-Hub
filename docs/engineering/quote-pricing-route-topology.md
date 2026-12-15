# Quote, pricing and route-prerequisite topology

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Scope:** Parcel/ride pricing, customer and admin shipment quotes, route modes, operational tariffs and integration quote selection  
**Mode:** Read-only source audit; documentation only

## 1. Executive summary

Logistic Hub does not have one pricing engine. It has several pricing authorities serving different commercial/execution modes:

1. **Legacy `PricingRule`** — zone/service pricing foundations for parcel draft creation and ride fare negotiation. Ride driver fare is proposed separately and accepted by the passenger.
2. **`PlatformRouteRate`** — fixed local-direct parcel route pricing, including customer transport charge, platform charge and driver payout.
3. **`PlatformOperationalTariff`** — hub-assisted route/leg/handling customer charges, with explicit availability and operational readiness dependencies.
4. **Partner agreement/rate-card pricing** — end-to-end partner route charges, with platform charge assessed separately.
5. **`PlatformDriverPayoutRule`** — internal compensation for local driver legs in operational/HAT execution; it is not a customer tariff.
6. **Admin-issued quotes** — manual partner quotes and admin operational-trip quotes, persisted as `ShipmentQuote` with source-specific snapshots and validation.
7. **Integration quote sessions/options** — a separate API aggregate bound to an integration billing-agreement version, external reference and idempotency records.

The route resolver classifies parcel routes as `LOCAL_DIRECT`, `HUB_ASSISTED` or `END_TO_END`. These route modes select different pricing sources and produce different delivery-leg plans. Quote acceptance re-resolves and revalidates the route and commercial snapshots before committing the quote and materializing delivery legs.

**High-priority finding:** the admin partner-quote service can issue `ADMIN_PARTNER_RATE_QUOTE` or `ADMIN_MANUAL_PARTNER_QUOTE` while the resolved route is `HUB_ASSISTED`. The customer quote-acceptance service explicitly rejects both sources for hub-assisted routes and requires `PLATFORM_OPERATIONAL_TARIFF`. This can create an offered quote that is guaranteed to be unselectable. The route-mode guard exists at acceptance but is missing at issuance.

**Quote-expiry finding:** `ShipmentQuote` rows whose expiry passes without a new assessment or acceptance remain stored as `OFFERED`; list responses expose the stored status and expiry timestamp. Expiry is updated lazily in selected acceptance paths, not by a quote-expiry worker.

No application code or production data was changed.

## 2. Pricing authority inventory

| Authority | Commercial purpose | Core scope | Lifecycle |
|---|---|---|---|
| `PricingRule` | Legacy connection/minimum/base/per-km/per-minute pricing | Service type, optional service zone, currency and effective dates | `isActive` plus effective window |
| `PlatformRouteRate` | Customer fixed price for a directed local parcel route | Origin zone, destination zone, service, category, weight/dimensions, currency | `DRAFT → ACTIVE → RETIRED` |
| `PlatformOperationalTariff` | Customer charges for operational route legs and hub handling | Scope/leg/operation, zone or hub locator, category, weight/dimensions, currency | `DRAFT → ACTIVE → RETIRED` |
| `PartnerAgreement` + `PartnerRateCard` + `PartnerRate` | Contracted transport-partner price | Verified partner, agreement, directed zones, category, weight/dimensions, currency | Agreement/rate-card status and effective windows; individual rate active flag |
| `PlatformDriverPayoutRule` | Internal local-driver compensation | Service zone, local leg type, category, weight, currency | `DRAFT → ACTIVE → RETIRED` |
| `ShipmentQuote` | Customer/admin commercial offer and accepted price snapshot | Booking/version/source/route/packages/charge breakdown | `OFFERED → ACCEPTED / REJECTED / EXPIRED / SUPERSEDED` |
| `IntegrationQuoteSession` / `IntegrationQuoteOption` | Integrator quote and selected option | Client, billing agreement version, external reference, route/options | Session `QUOTED → SELECTED → BOOKED` or `EXPIRED`; options `AVAILABLE → SELECTED / REJECTED / EXPIRED` |

Do not collapse customer charges, internal driver compensation and partner transport cost into one amount or one status machine. They have different payees, settlement paths and validation rules.

## 3. Route-mode resolver

`delivery-route-planner.resolveDeliveryRoute` first verifies that both endpoint service zones exist and are active, then resolves the route mode.

| Route mode | Selection condition | Planned topology | Pricing authority |
|---|---|---|---|
| `LOCAL_DIRECT` | Same-state endpoints, or a pinned direct-route snapshot | One `LOCAL_PICKUP` leg | `PlatformRouteRate` for fixed customer price; legacy driver negotiation remains a separate compatibility path |
| `HUB_ASSISTED` | Eligible verified active origin and destination hubs exist, or a previously pinned hub-assisted snapshot is revalidated | `LOCAL_PICKUP → INTERSTATE_TRANSPORT → FINAL_MILE` | `PlatformOperationalTariff` per leg/handling scope; separate driver payout rules for local-driver execution |
| `END_TO_END` | Cross-state route with no eligible hub-assisted route, or an explicitly pinned end-to-end snapshot | One `INTERSTATE_TRANSPORT` leg | Contracted partner rate card/agreement |

The resolver preserves a persisted `END_TO_END` snapshot. A hub activated after quote issuance must not silently turn a one-leg priced route into a three-leg plan. At quote acceptance, a fresh route resolution is compared to the persisted snapshot; a route change requires a new quote.

Hub-assisted snapshot validation checks exact hub identity, active/verified hub status, service zones, hub eligibility and the pinned ordered leg topology.

## 4. Customer-owned parcel quote path

### 4.1 Quote issuance

`customer-shipment-quotes.createQuote` runs in a serializable transaction and requires:
- booking exists, belongs to the sender and remains `DRAFT`;
- package facts exist;
- pickup and destination coordinates resolve to active/serviceable zones with the supplied zone hints reconciled;
- the booking is locked against concurrent quote/fulfilment changes;
- outstanding `OFFERED` quotes are superseded within the same transaction.

It then resolves route mode and selects the appropriate pricing source:

- `HUB_ASSISTED`: assess operational tariffs; unavailable tariff/readiness results are persisted as an assessment without a selectable quote. A quoted assessment creates a `PLATFORM_OPERATIONAL_TARIFF` source.
- `LOCAL_DIRECT`: assess the directed `PlatformRouteRate`; a successful result creates a `PLATFORM_ROUTE_RATE` source.
- `END_TO_END`: assess eligible partner rates and create one option per partner candidate using `PARTNER_RATE_CARD`.

Quotes are grouped by `assessmentGroupId`, versioned per booking and expire after 15 minutes by default.

### 4.2 Quote acceptance

`acceptQuote` requires the sender and a still-`DRAFT` booking. It verifies quote status and expiry, resolves service zones and route again, then validates the source-specific commercial snapshot:
- route topology and endpoint coordinates;
- package facts and measurements;
- current tariff/rate/rate-card/agreement identity and version;
- partner verification and effective dates;
- charge totals and currency;
- operational readiness and hub availability where applicable.

The accepted quote is atomically marked `ACCEPTED`; sibling options in its assessment group become `SUPERSEDED`. The booking receives a pricing snapshot and transitions:
- `ADMIN_OPERATIONAL_TRIP` → `AWAITING_PAYMENT`;
- other customer/admin shipment quotes → `AWAITING_PARTNER_ASSIGNMENT`.

The same transaction creates the delivery-leg plan and booking event. `createMultiLegPlan` uses the accepted route snapshot, not a newly inferred topology.

### 4.3 Quote lifecycle caveat

A fresh assessment supersedes outstanding `OFFERED` quotes. An acceptance attempt marks an expired quote `EXPIRED`. However, there is no scheduled shipment-quote expiry worker in the inspected runtime, and `listQuotes` returns stored quote status without converting an elapsed `OFFERED` status to `EXPIRED`. The API response includes `expiresAt`, but stored lifecycle state can lag wall-clock expiry.

Decide whether timestamp-based selectability is sufficient or add an embedded expiry worker/reconciliation view that marks expired offers and records the transition.

## 5. Admin quote paths

### 5.1 Partner quote

`partner-pricing.quote.service.issueQuote` issues either:
- `ADMIN_PARTNER_RATE_QUOTE` from an eligible partner rate card/rate; or
- `ADMIN_MANUAL_PARTNER_QUOTE` from an active verified partner agreement plus an explicit reason and supplied charge breakdown.

It allocates a new `ShipmentQuote.version`, supersedes earlier offered quotes and stores route, partner and commercial snapshots.

**Issuance/acceptance mismatch:** the issue service resolves route mode but does not reject `HUB_ASSISTED`. In contrast, `customer-shipment-quotes.acceptQuote` rejects both admin partner quote sources when the current route mode is `HUB_ASSISTED`, because hub-assisted pricing must come from platform operational tariffs. Add the same route-mode rule to quote issuance and a service-level regression test; do not rely on UI hiding the option.

### 5.2 Admin operational trip

`operational-trip-pricing.issueQuote` accepts an admin-authored per-leg execution plan tied to the currently resolved route and package snapshot. Each leg must be one of:
- `PLATFORM_MANAGED_DRIVER`: named payee and positive driver payout; or
- `PARTNER`: partner, agreement and positive execution cost.

The service verifies route leg sequence/type, active zones/hubs, partner agreement eligibility, total customer charge and internal execution cost. It creates a source-tagged `ShipmentQuote` with `ADMIN_OPERATIONAL_TRIP` provenance, author and immutable operational-leg snapshot.

On acceptance, the booking enters `AWAITING_PAYMENT`; `createMultiLegPlan` creates the defined execution legs. Platform-managed driver legs create a `ManualOperationalSettlement(status=PENDING)` record. Partner legs carry their partner/agreement/execution-cost snapshot. These are distinct internal execution obligations, not ordinary customer quote fare negotiation.

## 6. Platform tariff prerequisites

### 6.1 Directed platform route rates

A `PlatformRouteRate` can be published only when:
1. both endpoint service zones exist and are active;
2. both endpoint boundaries are valid;
3. both endpoint zones remain active at state/country level;
4. parcel service availability is effective;
5. the exact directed `PlatformRouteAvailability` is enabled;
6. the tariff uses one of the canonical platform weight bands;
7. the tariff effective window is valid; and
8. no active tariff overlaps the same directed route, service, category, currency, weight range and effective period.

Route availability is directed: origin → destination is not automatically the reverse corridor. Enabling availability also checks endpoint boundary overlap against other active service zones for that service, subject to the permitted nested-zone exception.

### 6.2 Operational tariffs

A `PlatformOperationalTariff` is scoped by route/leg/operation and a locator (service zone, hub pair or hub point), package category, weight/dimensions and currency.

Publishing requires:
- locator exists and remains serviceable;
- hub locators are active/verified and zone locators have active parcel availability;
- explicit availability for the exact tariff scope covers the tariff effective window;
- effective dates are valid; and
- no active tariff overlaps the same scope, locator, category, currency, weight range and effective period.

Operational quote assessment can return `NO_COVERAGE`, `REQUIRES_MEASUREMENT`, `REQUIRES_OPERATIONAL_PRICING` or a quoted result. A priced route can still remain pending execution review; price completeness is not executor readiness.

### 6.3 Driver payout rules are separate

`PlatformDriverPayoutRule` applies only to `LOCAL_PICKUP` and `FINAL_MILE` driver legs. Hub-transfer/interstate legs are partner-executed and return `NOT_APPLICABLE`. Every package needs a positive measured weight and exactly one active matching rule; zero or multiple matches block resolution.

This rule family determines internal driver compensation. It does not supply the customer's transport price and does not replace `PlatformOperationalTariff`.

## 7. Partner commercial prerequisites

Contracted end-to-end pricing requires:
- partner status ACTIVE and verification VERIFIED;
- active `PartnerAgreement` with matching currency and effective window;
- active/published `PartnerRateCard` with matching currency and effective window;
- active `PartnerRate` for the directed origin/destination/service;
- package category, weight and dimension fit;
- unambiguous rate selection; and
- a platform pricing rule/fee calculation where the partner assessment applies a separate platform charge.

Quote acceptance re-reads the agreement/rate/card and compares the stored snapshot, including IDs, versions, package scope and amount. Partner assignment later revalidates the selected agreement and any immutable HAT execution snapshot again. Quote validity does not permanently guarantee executor eligibility.

## 8. Integration quote and shipment path

Integration quotes are not `ShipmentQuote` rows at issuance. They use:
- `IntegrationQuoteSession` bound to client, external reference and billing-agreement ID/version;
- `IntegrationQuoteOption` rows for each available route/pricing option;
- `IntegrationIdempotencyRecord` for create/select operations; and
- a unique external reference.

Quote creation resolves service zones, verifies the active billing agreement, package facts and route mode, then assesses the same three route families: platform route tariffs, platform operational tariffs or contracted partner rates. The selected option is revalidated at selection time, including billing-agreement version, route snapshot, package-rate snapshot, amounts and partner/rate-card identity.

Option selection only changes the quote session to `SELECTED`; it does not create a shipment. A separate `integration.shipment.create` operation:
1. requires the selected quote and matching external fulfilment reference;
2. revalidates the selected option and billing agreement;
3. validates an external payment attestation for exact delivery amount and currency;
4. creates an integration-owned `ParcelBooking` with `paymentStatus=SUCCEEDED` and an immutable `INTEGRATION_QUOTE` pricing snapshot;
5. creates an accepted `ShipmentQuote` record for the booking;
6. materializes and validates the delivery-leg plan;
7. records the payment attestation and external shipment reference; and
8. changes the quote session from `SELECTED` to `BOOKED`.

Integration shipment creation does not use the customer-owned payment-attempt flow. Packing evidence must be frozen and dispatch explicitly authorized before integration dispatch is allowed.

Integration quote expiry is also lazy: get/accept operations mark an elapsed quoted session and its available options `EXPIRED`; no scheduled quote-expiry worker was found.

## 9. Candidate prerequisite DAG

The main customer parcel quote prerequisites are:

| Rank | Prerequisite | Enables |
|---:|---|---|
| 0 | Canonical geography and coordinate-to-service-zone resolution | Stable endpoint zone identities |
| 1 | Active state/country/zones and effective service availability | Serviceable endpoints |
| 2 | Directed route availability, or eligible verified hub topology, or partner end-to-end coverage | Route mode |
| 3 | Complete package facts and required measurements | Rate matching |
| 4 | Exactly one applicable active tariff/rate per package and currency | Commercial assessment |
| 5 | Platform fee and internal driver/partner allocation resolved | Complete charge breakdown |
| 6 | Immutable route, package, rate and commercial snapshots | Selectable quote |
| 7 | Customer/admin acceptance with full source-specific revalidation | Accepted quote and booking pricing snapshot |
| 8 | Delivery-leg plan materialized from accepted snapshot | Execution readiness |
| 9 | Executor readiness and selected driver/partner | Assignment/dispatch |
| 10 | Required payment or integration authorization | Execution start |

The integration path inserts billing-agreement version and external payment attestation prerequisites. Admin operational trips insert the approved per-leg execution/payee plan before quote acceptance.

These are prerequisites, so a topological sort is appropriate if each edge is defined as “must exist before.” Quote rejection, expiry, supersession and re-quote are lifecycle branches and must not be forced into this DAG.

## 10. Findings and next actions

1. **High — admin partner quote issuance can create an unselectable hub-assisted quote.** Add route-mode validation at issuance and tests for both rate-card and manual quote sources.
2. **Medium — expired ShipmentQuote rows can remain stored/displayed as OFFERED.** Define expiry ownership and add worker/reconciliation or explicitly document timestamp-derived selectability.
3. **Medium — no single pricing engine.** Preserve the distinct legacy, platform route, operational tariff, partner contract and internal payout authorities; document which source is permitted for each route mode.
4. **Medium — quote selection and shipment creation are separate for integrations.** Keep selected quote session, payment attestation and shipment creation as separate idempotent operations.
5. **High operational dependency — accepted snapshots are revalidated at several boundaries.** Keep quote acceptance, delivery-plan materialization, execution-readiness and executor assignment checks aligned; a quote is not a permanent authorization to execute.

The source-level audit did not query production quote rows, active rate records, service availability or partner agreements and did not run the test suite. No application code, schema or production data was changed.


## 11. Critical end-to-end partner quote payment bootstrap gap

The source contains a missing prerequisite path for customer-owned `END_TO_END` partner shipments:

1. Customer quote acceptance sets the parcel booking to `AWAITING_PARTNER_ASSIGNMENT` and creates one ready `INTERSTATE_TRANSPORT` delivery leg.
2. `partner-execution.assignLeg` requires `ParcelBooking.paymentStatus = SUCCEEDED` before it will create a `PartnerDeliveryAssignment`.
3. `payments.service.initialize` requires `ParcelBooking.status = AWAITING_PAYMENT` and either an existing `DriverAssignment` or an `ADMIN_OPERATIONAL_TRIP` quote. A customer partner-rate quote has neither.
4. The end-to-end route has no local-driver leg, so the normal driver-offer acceptance path cannot create the `DriverAssignment` that would unlock payment.
5. No customer-owned external payment-attestation path was found; the external attestation path belongs to integration shipment creation.

**Result:** the accepted customer end-to-end partner quote has no supported payment bootstrap in the inspected source. Partner assignment is blocked until payment succeeds, while customer payment initialization is blocked because there is no driver assignment and the quote is not an admin operational trip. This is a source-derived unreachable path; no live booking was created to reproduce it.

The integration route is different: it requires external payment attestation before creating the integration-owned booking with `paymentStatus=SUCCEEDED`, after which partner assignment can proceed. That does not solve the customer-owned path.

**Required design decision before implementation:**
- Define whether customer payment is collected before partner assignment (most likely for this route) or whether a pre-payment partner reservation is required.
- If collecting first, explicitly authorize payment initialization for accepted, quote-backed `END_TO_END` partner bookings in `AWAITING_PARTNER_ASSIGNMENT`, with a partner allocation/settlement snapshot and a ledger liability model. Do not simply bypass the existing assignment check.
- If reserving first, define a pre-payment partner reservation state, expiry/release worker, partner acceptance policy and payment-failure recovery. Do not overload `PartnerDeliveryAssignment`'s post-payment `ASSIGNED/ACCEPTED/IN_TRANSIT` states without a deliberate schema/state-machine design.
- In either case, test the complete customer path from quote acceptance through payment, partner assignment, custody completion, PartnerPayable creation and settlement.

This is a high-priority commercial execution blocker for the customer-owned end-to-end partner route.

---

## 10. 15 December 2026 topology update — pricing is downstream of region activation

Pricing remains split across legacy `PricingRule`, `PlatformRouteRate`, `PlatformOperationalTariff`, partner rate cards and driver payout rules. Their current geographic keys are largely `ServiceZone` or directed pairs of `ServiceZone` IDs.

The target administrative order separates these concerns:
- State region activation must not require a service or a price.
- LGA service activation establishes the service endpoint; it does not publish a route or tariff.
- Route availability is a directed operational decision.
- A quote/booking must still validate the applicable price for its selected route mode.
- Driver payout and partner cost remain distinct from customer charges.

Current code still has a service activation pricing gate for service types selected by `serviceRequiresZonePricing`. That gate is a known mismatch with the target and must be removed from region/service activation only after equivalent quote-time validation is confirmed for every affected service.

The target endpoint key is an LGA-service activation (or equivalent stable service endpoint), while accepted quotes and bookings retain immutable commercial snapshots. See [the LGA service capability topology audit](service-region-lga-service-capability-topology-audit.md).

---

## 11. Integration and partner quote consumers — 15 December 2026 audit

Integration quote assessment resolves coordinate inputs to service-zone IDs, validates those IDs for Parcel Delivery, invokes the shared delivery route planner, then assesses platform route rates, operational tariffs or partner rate cards according to route mode. Quote and accepted shipment snapshots persist State-zone IDs for origin, destination and route legs. Shipment creation revalidates the accepted route, active zone/service availability and exact commercial snapshots.

Partner quote creation also resolves a delivery route and persists partner agreement, rate-card/version, package-rate and route snapshots. Partner execution later verifies those immutable snapshots before assignment/execution.

These are legitimate quote/commitment and execution dependencies. They do not belong in region activation. The target is to add canonical LGA and LGA-service endpoint identity to new quote/route snapshots while preserving old ServiceZone IDs and commercial snapshots. At quote and shipment commitment, validate the exact endpoint service activation and applicable rate/route; never rewrite the economics of an accepted quote based on later service-region changes.

See [the service-region/LGA capability audit](service-region-lga-service-capability-topology-audit.md).
