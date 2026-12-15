# Service region, LGA service capability and operations topology audit

**Audit date:** 15 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Audited source revision:** `9004cdd66c41c9949a060756cceab8760895ba2b`  
**Mode:** Read-only source audit; this change updates documentation only  
**Production impact:** None. No schema, application code, database, deployment, or production data was changed.

## 1. Objective and target workflow

Separate geographic service-region lifecycle from service capabilities, driver operations, hubs, route availability and commercial pricing.

The intended administrative sequence is:

1. Activate a State-level service region as a geographic/administrative scope.
2. Select the LGAs within that State that the region will serve.
3. Activate one or more service capabilities independently for each selected LGA.
4. Assign eligible drivers to the LGA/service combinations they can execute.
5. Configure directed routes, route availability and pricing as separate commercial/operational work.
6. Allow bookings and dispatch only when the runtime prerequisites for the requested service and endpoints are satisfied.

The sequence is an administrative setup order, not a claim that every later module must be configured before the region can exist. A region with no selected LGA, service, driver, route or tariff is a valid configured geographic container, but it must not be presented as bookable coverage.

**Important distinction:** decoupling activation does not remove runtime dependencies. A quote may require an effective tariff; dispatch requires an eligible executor; a hub-assisted route requires eligible hubs and operational readiness. Those checks belong at quote, route, hub or dispatch execution—not at geographic-region activation.

## 2. Executive findings

The current implementation is not yet aligned with this target:

1. **State-only admin creation:** `createServiceZoneAdminSchema` accepts State identity and metadata but no LGA selection. `service-zones.admin.service.js#create` explicitly writes `lgaId: null`, `coverageScope: STATE_WIDE`, `boundaryGeoJson: null`, and `isActive: false`.
2. **Service activation is coupled to region activation:** `setActive` rejects a region with no enabled service (`SERVICE_AVAILABILITY_REQUIRED`). Enabling some service types also requires an effective `PricingRule` through `serviceRequiresZonePricing`.
3. **Service availability is State-region scoped:** `ServiceAvailability` is unique on `[serviceZoneId, serviceType]`. It cannot express Parcel Delivery in LGA A and Passenger Ride in LGA B within the same State region.
4. **LGA associations are not sufficient by themselves:** `ServiceZoneLga` exists, and the point resolver has LGA eligibility logic, but the current booking location resolver has a one-zone shortcut that returns the only zone in a State without testing whether the resolved LGA belongs to that zone. The booking assessment calls this shortcut.
5. **Driver coverage is region scoped:** `DriverCoverage` is unique on driver + service zone + service type, not on driver + selected LGA + service capability.
6. **Routes and rates are region-pair scoped:** route availability, platform route rates and partner rates use origin/destination `ServiceZone` IDs. They do not identify the selected LGA/service capability at either endpoint.
7. **Hubs are region anchored:** `HubPoint` and `HubApplication` require a `serviceZoneId`. Delivery legs and hub execution records retain zone references.
8. **Bookings preserve region references:** parcel and ride bookings persist pickup/destination `ServiceZone` IDs. These are historical references and must not be deleted or repurposed during separation.
9. **Current activation and older documentation disagree:** current activation readiness returns `boundaryStatus: NOT_REQUIRED` from the service activation helper. Older geography documentation describes geometry/canonical-containment checks as activation prerequisites. Those statements must not be treated as current code behaviour without a new implementation audit.

## 3. Current dependency matrix

| Module / model | Current geographic/service dependency | Classification today | Target responsibility |
|---|---|---|---|
| Country / State / LGA | Canonical administrative identity and hierarchy | Necessary foundation | Own geography and administrative identity only |
| `ServiceZone` | State identity, optional legacy LGA, activation flag, boundary, and relations to service, driver, booking, hub, route and pricing records | Overloaded aggregate; compatibility anchor | Retain as stable State-level ServiceRegion identity during transition |
| `ServiceZoneLga` | Join table associates a region with selected LGAs; composite State consistency FKs | Useful foundation, not yet end-to-end | Explicit selected-LGA membership owned by region coverage |
| `ServiceAvailability` | One row per `serviceZoneId + serviceType` | Wrong granularity for per-LGA service | Replace/augment with LGA-service activation records |
| Driver capability grants / vehicle capabilities | Driver/vehicle capability and approval, independent of service region | Correctly separate | Keep independent; use as runtime eligibility predicates |
| `DriverCoverage` | Driver + region + service type | Transitional / too coarse | Driver coverage per selected LGA-service activation |
| Dispatch / offers / assignments | Checks active region/service availability and driver coverage for endpoint zone IDs | Necessary runtime dependency, wrong endpoint granularity | Resolve LGA-service activation, then apply capability, KYC, vehicle, location, capacity and assignment predicates |
| `PlatformRouteAvailability` | Directed origin region → destination region + service type | Separate module, but too coarse for selected-LGA operations | Directed LGA-service endpoint pair; independent lifecycle |
| `PlatformRouteRate` | Directed region pair + service/category/weight/currency | Commercial concern incorrectly coupled to region IDs | Price a configured directed service route; no role in region activation |
| `PricingRule` | Optional region/global legacy service pricing | Commercial configuration; currently leaks into activation for some services | Validate at quote/booking pricing stage, not region activation |
| `PartnerRate` | Partner rate card + directed region pair + service/package | Partner commercial concern | Resolve against LGA/service route endpoints; retain rate-card ownership |
| `PlatformOperationalTariff` / availability | Zone and/or hub scoped route-leg/handling tariff | Execution/commercial concern | Remain separate; validate only for the route mode/operation that consumes them |
| `HubPoint` / `HubApplication` | Required region FK; hub status, verification, location and capacity | Physical execution asset anchored to broad region | Add explicit LGA context; keep hub approval/operations separate from region activation |
| `ParcelBooking` / `RideBooking` | Persist pickup and destination region FKs | Historical/transactional reference; necessary compatibility link | Preserve IDs; additionally persist resolved State/LGA and LGA-service activation snapshot/IDs |
| `DeliveryLeg` | Origin/destination region FKs and optional hub FKs | Execution route snapshot; necessary history | Preserve legacy region refs; add precise LGA-service endpoint context for new legs |
| `HubIntakeDisposition` | Optional destination region plus hub/booking/leg references | Operational exception workflow | Resolve destination through LGA-service coverage; preserve historical disposition |
| Integration quote session | Scalar pickup/destination region IDs in its assessment/session context | Integration compatibility reference | Add endpoint LGA/service resolution snapshot; do not let integration own geography |

## 4. Concrete source evidence

### 4.1 Region administration and activation

- `src/modules/geography/service-zones.admin.validators.js`: create schema accepts `stateId`, `code`, `name`, and optional service availability; it has no `lgaIds` field.
- `src/modules/geography/service-zones.admin.service.js#create`: creates a State-wide inactive region and sets `boundaryGeoJson: null`; it writes initial service availability if supplied.
- `src/modules/geography/service-zones.admin.service.js#setActive`: requires at least one enabled service and runs service-specific activation checks.
- `assertServiceActivationReady` in the same file checks effective availability, invokes `serviceRequiresZonePricing` for applicable service types, and checks State-level duplicate/consolidation conditions. Its returned boundary status is `NOT_REQUIRED`.
- `listReadiness` in the same file hardcodes `coverageScope: STATE_WIDE`, returns every State LGA as `lgas`, and computes readiness against region-level availability.
- `src/features/service-areas/pages/ServiceAreasPage.tsx`: the current UI says every LGA in the State is included automatically and requires at least one service before creating a region.

### 4.2 LGA resolver mismatch

- `src/modules/geography/service-zone-resolution.js#resolveServiceZoneForAdministrativeLocation` returns the only zone in a State immediately when `stateZones.length === 1`. This path does not call `administrativeEligibility`.
- The same function checks selected-LGA membership only in its multi-zone legacy fallback.
- `src/modules/parcels/parcel-booking-location-assessment.js` and `src/modules/rides/ride-booking-location-assessment.js` call `resolveServiceZoneForAdministrativeLocation` after resolving canonical State/LGA identity.
- `resolveServiceZoneForPoint` in `service-zone-resolution.js` does have selected-LGA eligibility logic, but that does not make the booking path LGA-safe while the booking assessment uses the State resolver above.

**P0 correctness issue for the target design:** do not enable selected-LGA serviceability by merely populating `ServiceZoneLga`. The booking resolver must require membership for every selected-LGA region, including the single-zone case, and must then require an active service assignment for the resolved LGA and requested service.

### 4.3 Service and driver operations

- `ServiceAvailability` in `prisma/schema.prisma` has unique key `[serviceZoneId, serviceType]`.
- `DriverCoverage` has unique key `[driverProfileId, serviceZoneId, serviceType]`.
- `src/modules/drivers/driver-dispatch-eligibility.js` builds eligibility from approved capability, approved vehicle capability/documents, and coverage rows whose related service zone is active and offers the required service.
- `src/modules/dispatch/dispatch.service.js` checks both booking endpoint region IDs and requires driver coverage at both endpoint zones.
- Driver KYC, verification, suspension, online/available state, vehicle approval, fresh location, pickup radius and active assignment checks are separate eligibility dimensions. They should not be moved into geographic activation.

### 4.4 Routes, pricing, hubs and execution

- `PlatformRouteAvailability`, `PlatformRouteRate` and `PartnerRate` store directed region-pair IDs.
- `PlatformDriverPayoutRule` stores a service-zone ID; operational tariffs and tariff availability may store a service-zone and/or hub scope.
- `HubPoint` and `HubApplication` require a service-zone FK. `delivery-route-planner.js` discovers eligible hubs by service-zone ID and pins those hubs into delivery-leg topology.
- `ParcelBooking`, `RideBooking` and `DeliveryLeg` each persist service-zone endpoint FKs. Those FKs have historical and operational value; do not cascade-delete, rename or repurpose them as LGA IDs.

## 5. Proposed logical ownership boundaries

This is a target design, not a description of deployed schema.

### A. Service Region (State scope)

Owns:
- State identity and stable region ID;
- region lifecycle (draft/active/suspended);
- administrative State association;
- selected-LGA membership management.

Must not require:
- any enabled service;
- driver coverage;
- hub activation;
- route availability;
- route pricing or tariffs.

The existing `ServiceZone` can remain the compatibility identity initially. Avoid introducing a duplicate `ServiceRegion` table unless a later audited need justifies it.

### B. Region LGA membership

Use the existing `ServiceZoneLga` join as the foundation for explicitly selected LGAs. The membership relationship must be authoritative for all downstream service resolution. It is not equivalent to enabling a service in that LGA.

### C. LGA Service Activation

Introduce a distinct logical record, for example `ServiceZoneLgaService`, unique by region-LGA membership + service type. It owns:
- service type;
- enabled/suspended state;
- effective availability window;
- service-specific configuration;
- activation audit history.

A region can have zero LGA memberships; an LGA membership can have zero, one or several enabled services. Multiple service types in the same LGA must be supported without duplicate region records.

### D. Driver operations

Keep driver identity, KYC, verification, vehicle approval and capability grants independent. Change coverage from broad region/service to explicit LGA-service coverage. Dispatch should only select a driver if:
- the booking/leg endpoint resolves to an active LGA-service activation;
- the driver has enabled coverage for that activation;
- the driver and vehicle satisfy capability/KYC/document predicates;
- location freshness, pickup radius, availability and assignment constraints pass.

### E. Route and commercial configuration

Keep these as independent modules:
- directed route availability;
- platform route rates;
- partner rate cards/rates;
- operational tariffs and hub handling charges;
- driver payout rules.

Their endpoint identity should become LGA-service based (or reference a stable service-endpoint aggregate). Pricing is required when a quote/booking mode consumes it, not when a State region is activated.

### F. Hub operations

A hub is a physical operational asset, not a service-region activation prerequisite. Keep application, verification, status, operator membership, capacity, accepted parcel types, intake and custody lifecycles independent. Associate a hub with its actual State/LGA and require the relevant active LGA service only when the hub is used for a service workflow.

### G. Booking and delivery history

Keep current `pickupServiceZoneId` / `destinationServiceZoneId` and delivery-leg region FKs during migration. New booking and delivery-leg records should also capture:
- canonical State ID and LGA ID for each endpoint;
- the service activation ID/version used for serviceability;
- the route and pricing snapshots applicable at commitment time.

Historical bookings must remain readable if region membership or service activation later changes. A later deactivation must not rewrite a completed booking's historical serviceability decision.

## 6. Dependency rules: what blocks what

| Operation | Must require | Must not require |
|---|---|---|
| Activate State region | Valid State identity; authorized actor; region-level lifecycle checks | Service availability, driver coverage, hub, route, tariff |
| Select LGA | LGA belongs to region's State; membership constraints and audit | Driver, route or price |
| Activate service in LGA | Active region; selected LGA membership; service-specific geographic/operational prerequisites; effective service schedule | Driver assignment, route tariff unless the service definition truly requires a local tariff to be serviceable |
| Assign driver coverage | Selected LGA-service activation; driver and vehicle eligibility; authorized coverage mutation | Route price publication |
| Enable directed route | Active service endpoint at both ends; route-specific constraints | Driver assignment unless policy explicitly requires minimum capacity |
| Publish route pricing | Valid route endpoint pair; commercial validation and effective window | Geographic region activation mutation |
| Create/accept quote | Active endpoint service; applicable route and tariff/rate for selected route mode; package/ride constraints | Unrelated services, drivers or hubs not used by the selected route mode |
| Dispatch | Accepted/eligible booking or leg; active service endpoints; route/leg readiness; eligible driver or partner | Unrelated pricing modules or services |

## 7. Migration and compatibility sequence

Do not implement this as one large rename or destructive migration.

1. **Contract and consumer inventory:** finish exact read/write tracing for dispatch lanes, rides, parcels, hubs, route planner, partner execution, pricing, integrations, admin APIs and frontend pages.
2. **Additive data model:** add per-LGA service activation and endpoint references; retain existing region IDs and legacy availability/coverage rows.
3. **Admin lifecycle:** region activation with no service; explicit LGA selection; per-LGA multi-service activation and readiness.
4. **Booking resolution:** resolve canonical State/LGA first, enforce selected-LGA membership, then resolve the requested service activation. Preserve historical region IDs.
5. **Driver coverage and dispatch:** dual-read/dual-write only where necessary during a bounded compatibility period; prove no driver is eligible through a disabled or unselected LGA.
6. **Route, hub and pricing migration:** move endpoint selection to LGA-service identities without rewriting accepted booking/leg snapshots.
7. **Retirement:** remove legacy zone-level service/coverage paths only after production reference counts, backfill verification, replay tests and historical read compatibility pass.

Every database change requires a separate migration plan, disposable PostgreSQL rehearsal, production read-only inventory, backup/rollback strategy and explicit approval. This audit does not authorize any migration or production mutation.


## 9. Remaining consumer audit — hubs, partner execution, rides and integrations

### 9.1 Hub application and lifecycle

Source paths inspected:
- `src/modules/hub-applications/hub-applications.service.js`
- `src/modules/hub-points/hub-points.admin.service.js`
- `src/modules/hub-points/hub-points.service.js`
- `src/modules/hub-additional-operations/hub-additional-operations.service.js`
- `src/modules/delivery-legs/delivery-route-planner.js`

Findings:
- Hub application submission loads the supplied `serviceZoneId` and rejects when the zone or parent geography is inactive.
- Approval creates a hub point using the application's `serviceZoneId`; approval creates a pending hub, not an active operational hub.
- Admin hub registration also requires an active State zone. The code comment explicitly says hubs are assigned to State zones and GPS-to-State/LGA resolution is handled later in booking/discovery.
- Public hub service configuration is separately stored per hub and service type. Hub activation has its own operator verification, opening-hours, accepted-parcel-type and capacity requirements.
- Hub discovery checks active hub status, active region and effective Parcel Delivery availability. For LGA-filtered discovery it resolves coordinates to canonical LGA and filters by the resolved LGA name; the hub itself remains attached to a State zone.
- Hub-assisted route planning selects hubs by `serviceZoneId`, checks their region's Parcel Delivery availability, and pins hub IDs and zone IDs into route snapshots.
- Additional hub operations are correctly gated by active hub membership, leg association and confirmed custody intake. These are execution/custody requirements, not region activation prerequisites.

Target:
- Keep hub application, verification, operator membership, physical readiness, public discoverability and custody as independent hub lifecycles.
- Add canonical State/LGA identity to each hub; do not infer the hub's operational LGA solely from a mutable GPS lookup on every read.
- A hub can be registered in an active geographic region without activating a service region-wide. It becomes eligible for a Parcel Delivery workflow only when its LGA has the required active service assignment and its own hub/public-service readiness is satisfied.
- Route planning should select hubs compatible with the exact LGA-service endpoints and route mode. Preserve hub IDs and historical route snapshots on existing legs.

### 9.2 Ride dispatch

Source path: `src/modules/rides/ride-dispatch.service.js`.

Ride dispatch selects drivers with approved/active vehicle type and `DriverCoverage` for Passenger Ride at both pickup and destination `ServiceZone` IDs. This mirrors parcel dispatch's zone-level coverage model. The service's separate driver status, availability, no-active-assignment and vehicle checks remain valid runtime eligibility rules.

Target: resolve ride pickup/destination to canonical LGAs and active Passenger Ride LGA-service activations, then require driver coverage for both endpoint activations. Do not make driver coverage a prerequisite for region activation or for enabling Passenger Ride in an LGA.

### 9.3 Partner execution and partner pricing

Source paths:
- `src/modules/partner-execution/partner-execution.service.js`
- `src/modules/partner-pricing/partner-pricing.quote.service.js`
- `src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js`
- `src/modules/partner-settlement/partner-settlement.service.js`

Partner execution validates the immutable execution/rate snapshot and partner assignment readiness; it does not own geographic region activation. Partner quotes resolve a route, persist the route snapshot and keep partner rate-card/agreement/version and package-rate snapshots with the quote. The geographic endpoints embedded in these snapshots are still service-zone IDs.

Target: retain partner membership, agreement, verification, rate-card lifecycle, assignment, custody and settlement as separate domains. Change route eligibility and partner-rate matching to use directed LGA-service endpoints. Do not let partner rate-card publication block region or LGA service activation; a partner-priced quote must still fail closed if no effective matching agreement/rate exists.

### 9.4 Integration quote and shipment

Source paths:
- `src/modules/integrations/integration-quote.service.js`
- `src/modules/integrations/integration-shipment.service.js`
- `src/modules/parcels/customer-shipment-quotes.service.js`

Integration quote resolution obtains pickup/destination service-zone IDs from coordinates, validates serviceable zone IDs, calls the shared delivery route planner, then assesses platform route tariffs, platform operational tariffs or end-to-end partner rates depending on route mode. The route snapshot stores region IDs for origin, destination and each leg.
Accepted integration shipment creation revalidates the selected quote option, immutable rate snapshots, route availability and active zone/service availability before creating the shipment. This is correct transactional quote/commitment behaviour, but it is still region/service scoped rather than LGA-service scoped.

Target: add canonical State/LGA and LGA-service activation references to quote assessment and immutable route snapshots. At shipment creation, revalidate the exact endpoint activations and route mode while retaining the historical service-zone IDs and commercial snapshots. Never recalculate an accepted historical quote against a different LGA/service assignment and silently rewrite its economics.

### 9.5 Frontend admin/API contract

Frontend paths inspected in `Olexxee/logistic-frontend`:
- `src/features/service-areas/pages/ServiceAreasPage.tsx`
- `src/features/service-areas/api/service-areas.api.ts`
- `src/features/admin/pages/AdminDispatchCoveragePage.tsx`
- `src/features/admin/pages/AdminDriverOperationsPage.tsx`
- `src/features/admin/pages/AdminHubApplicationsPage.tsx`
- `src/features/admin/pages/AdminHubLifecyclePage.tsx`
- `src/features/admin/pages/AdminPlatformRoutePricingPage.tsx`

Findings:
- Service Areas explicitly says one zone represents the entire State and every LGA is included automatically. Region creation requires at least one service.
- Its API types expose `coverageScope: STATE_WIDE` and region-level `ServiceAvailability`; no LGA membership or LGA-service mutation API is exposed.
- Dispatch Coverage selects a driver, State service zone and service type. It cannot target a selected LGA.
- Driver Operations displays coverage as region + service.
- Hub Lifecycle registration selects active, boundary-valid, Parcel-enabled State zones. This embeds region-wide Parcel readiness into hub registration.
- Route Pricing selects origin and destination zones and requires route-eligible zone boundary and Parcel availability. This is route/pricing readiness, not region activation.

Target: update admin workflows as separate workspaces with shared read models but independent mutations: region lifecycle; LGA membership; LGA-service activation; driver coverage; hub lifecycle; route availability; pricing. UI must show precise LGA/service status rather than imply all LGAs inherit every State service.

## 10. Revised dependency classification

| Relationship | Classification | Required design |
|---|---|---|
| Region → LGA membership | Direct ownership | Explicit selected-LGA join |
| LGA membership → LGA service activation | Direct ownership | Separate activation record per service |
| LGA service activation → driver coverage | Runtime eligibility relationship | Coverage FK to exact LGA-service activation |
| LGA service activation → route endpoint | Runtime route prerequisite | Directed endpoint pair; route availability separate |
| LGA service activation → hub discovery | Runtime hub eligibility | Hub LGA + public service + active LGA service |
| LGA service activation → quote | Runtime serviceability prerequisite | Validate at quote and commitment |
| Route → route tariff / partner rate | Commercial dependency | Keep rates and route publication separate |
| Hub custody → delivery leg | Operational dependency | Preserve intake/handover/custody controls |
| Region activation → service/driver/hub/route/price | Misplaced current prerequisite | Remove from region lifecycle |
| Historical booking/leg → ServiceZone FK | Compatibility/history | Preserve; add LGA/service snapshots |

## 11. Audit completion boundary

The remaining focused source pass now covers hub applications and lifecycle, public hub discovery, hub additional operations, hub-assisted route planning, parcel and ride dispatch coverage, partner quote/execution snapshot handling, integration quote/shipment commitment, and the key admin frontend pages/API contracts.

This is a **source-level topology audit**, not a production data audit. It does not establish actual production row counts, orphan references, active hubs, driver coverage distribution, route/rate inventory or quote-history completeness. Those require a separate read-only production inventory before any migration design is approved.

Known high-risk implementation gaps before selected-LGA rollout:
1. Booking location resolver single-zone fast path bypasses selected-LGA membership.
2. Region activation still requires enabled services and some pricing.
3. ServiceAvailability and DriverCoverage are region/service keyed.
4. Dispatch, hubs, routes, partner rates and integrations still consume region-level endpoints.
5. Admin UI/API exposes no selected-LGA membership or LGA-service activation flow.

The Prisma `P2024` and `P2028` issue remains deferred and outside this audit.
