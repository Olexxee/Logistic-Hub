# Driver operations and LGA coverage separation

**Audit date:** 15 December 2026  
**Audited backend revision:** `3d7daf49dc943d0f89f548a32670cfe8c55ac8cb`  
**Mode:** Read-only source and production-schema audit; design and implementation sequencing only  
**Production impact:** None. No application code, schema, production data, or deployment was changed by this audit.

## 1. Decision

Driver operations must own driver-side eligibility and coverage configuration independently of service-region activation and service capability activation.

The proposed ownership boundary is:

- **Service Region:** State identity, region lifecycle and selected-LGA membership.
- **Service Capability:** Whether a service is operationally enabled for a specific LGA, including effective dates and service configuration.
- **Driver Operations:** Driver verification, driver capability grants, vehicle capability/verification, availability, location and the LGAs/services a driver is willing and authorized to cover.
- **Dispatch:** Consumes all relevant predicates and chooses an eligible executor. It does not own service activation, driver coverage configuration, vehicle capability or pricing.
- **Route Availability and Pricing:** Own directed route availability and commercial rates. They do not determine geographic region activation or driver eligibility.

A configured driver coverage record is not proof that the service is active in that LGA. Conversely, enabling a service in an LGA does not imply that any driver or vehicle can execute it.

## 2. Source findings at the audited revision

### 2.1 Driver profile availability is global

`DriverProfile` currently stores `isOnline` and `isAvailable` as profile-wide booleans. This is too coarse if drivers can opt into different services independently. A driver marked available for one service currently appears globally available to dispatch queries for another service, subject to the other eligibility predicates.

The current `setAvailability` service also requires at least one enabled `DriverCoverage` record whose related `ServiceZone` is active and whose zone-level `ServiceAvailability` is effective. This makes driver availability dependent on service-region and service-capability activation.

### 2.2 Driver coverage is region-scoped

The current `DriverCoverage` unique key is:

`driverProfileId + serviceZoneId + serviceType`

It cannot express a driver's coverage in one LGA but not another LGA within the same State-level region.

The driver profile API includes the related service zone. Admin coverage mutations and driver availability readiness also read the service zone and its zone-level availability.

### 2.3 Dispatch uses booking zone IDs as coverage keys

The parcel dispatch path:
1. Loads the booking's pickup and destination `ServiceZone` IDs.
2. Verifies both zones are active and have effective Parcel Delivery availability.
3. Requires the candidate driver to have enabled `DriverCoverage` rows for both zone IDs.
4. Applies KYC, driver capability, vehicle capability, online/available, location freshness, pickup radius and active-assignment checks.

This still treats region-level service availability as a dispatch predicate and cannot distinguish two LGAs inside one State region.

The shared `eligibleParcelAssignmentDriverWhere` helper has the same region-based coverage contract through `requiredServiceZoneIds`.

### 2.4 Booking LGA resolution is not persisted as first-class booking columns

Parcel and ride booking assessments resolve canonical State/LGA identity and enforce exact LGA/service activation. The parcel booking creation event metadata stores the resolved endpoint State/LGA IDs and geography provenance. Ride creation event metadata stores equivalent location-resolution data.

However, `ParcelBooking` and `RideBooking` currently persist endpoint `ServiceZone` IDs and coordinates, not dedicated pickup/destination LGA foreign keys or immutable administrative identity snapshots. Dispatch primarily reads the persisted zone IDs. Event metadata is useful audit evidence but should not become an undocumented operational join contract.

This is the principal prerequisite for LGA-based driver coverage: dispatch must consume authoritative, persisted endpoint LGA identity rather than infer an LGA from a State-level zone ID.

### 2.5 Service activation data is already LGA-scoped in the application contract

The current booking repositories load `ServiceZoneLga` associations and their effective `LgaServiceAvailability` rows. The booking resolver requires an exact State/LGA association and the requested service type. This is the correct direction for booking serviceability.

The production database audit on 15 December 2026 found that the migration `20261215130000_geo_multi_02_lga_service_activation` had not been applied and `lga_service_availability` did not exist in the inspected production database. The application contract and production schema therefore remain out of sync. Do not treat successful source-level implementation as proof that production booking paths are operational.

## 3. Target driver-coverage model

Introduce an additive LGA-based coverage model rather than repurposing the existing `DriverCoverage` table in place.

Candidate logical key:

`driverProfileId + lgaId + serviceType`

Candidate fields:
- `driverProfileId`
- `lgaId`
- `serviceType`
- `isEnabled`
- `startsAt` / `endsAt` (if coverage needs scheduled availability; otherwise keep scheduling in availability)
- audit timestamps and actor/reason evidence through the existing operational-audit mechanism

The LGA is globally unique in the current schema, and its State relation establishes State ownership. Avoid storing a second independent State identifier unless a composite FK is needed for an integrity constraint.

**Important:** this model represents a driver's operating coverage preference/authorization, not the LGA service activation itself. It must not require the service to be currently enabled merely to save a coverage preference. Dispatch checks both records independently.

Keep legacy `DriverCoverage` during a compatibility period. Do not delete, reinterpret or bulk-convert its rows until dependent dispatch, assignment, offer, recovery and admin workflows have been migrated and reconciled.

## 4. Target dispatch eligibility contract

For each requested booking endpoint, dispatch should evaluate separate predicates:

1. Booking endpoint has a persisted canonical LGA identity.
2. The endpoint's State-level service region is active and the LGA belongs to that region.
3. The requested service is enabled and effective for that exact LGA.
4. The driver has enabled and effective coverage for that exact LGA and service.
5. The driver has the approved driver capability required by the work type.
6. The driver has an active, verified vehicle with the matching vehicle capability and required documents.
7. Driver verification/KYC/suspension requirements pass.
8. Driver availability and online state pass for the requested service.
9. Driver location is fresh and within pickup radius.
10. No conflicting active assignment exists.

These are independent checks. Do not merge service activation, driver coverage, KYC, vehicle capability, location or assignment lifecycle into one readiness flag.

For a direct parcel assignment requiring the same driver to serve both endpoints, require coverage for both endpoint LGAs. If the route is partner-operated or split into delivery legs, evaluate the executor against the exact leg's origin/destination and executor role; do not require one local driver to cover every endpoint of a multi-leg route.

## 5. Availability decision

The current profile-wide `isOnline` and `isAvailable` fields conflate presence with service-specific dispatch availability.

Recommended transition:
- Keep profile-level online presence as a driver presence signal.
- Introduce service-specific availability records keyed by driver and service type.
- Validate service-specific availability against driver capability, an active verified vehicle and at least one enabled LGA coverage record for that service.
- Dispatch filters by the requested service's availability, not a global boolean alone.
- Active-assignment concurrency remains a separate invariant and must be enforced transactionally when offers/assignments are created.

Do not remove the legacy booleans in the first migration. Add the new contract, dual-read only where compatibility is explicitly needed, and remove old semantics after all dispatch lanes and clients have moved.

## 6. Booking geography persistence prerequisite

Before dispatch can use LGA coverage, persist canonical endpoint geography on new bookings.

Candidate additive fields for both parcel and ride bookings:
- `pickupStateId`
- `pickupLgaId`
- `destinationStateId`
- `destinationLgaId`
- optional immutable resolution metadata/version snapshot, or a reference to a dedicated geography snapshot record

Use foreign keys to the canonical State/LGA records where practical. Validate that each LGA belongs to its paired State. Keep existing `pickupServiceZoneId` and `destinationServiceZoneId` unchanged as compatibility and historical region references.

The write must occur in the same serializable transaction as the booking and creation event, using the same canonical geography assessment already performed by the booking service. Quote acceptance/revalidation and integrations must use the same endpoint contract.

Existing records need an explicit migration policy:
- Preserve their current zone references.
- Backfill only where coordinates can be resolved unambiguously against the authoritative operational geography snapshot.
- Keep unresolved records null and block new LGA-dependent dispatch for them with a clear operational reason.
- Never infer an LGA from a State-wide zone ID.
- Do not use booking-event JSON as a substitute for validated foreign keys in the long term.

## 7. Route availability and pricing remain separate

Current `PlatformRouteAvailability`, `PlatformRouteRate` and `PartnerRate` use directed origin/destination `ServiceZone` IDs. That is a separate granularity problem, not part of the driver-coverage migration.

Do not combine route/pricing schema changes with driver coverage. First preserve the current route and tariff authorities while documenting their endpoint contract. A later route phase can add directed LGA-service endpoint identity and migrate route availability/rates independently, retaining the existing region IDs for historical compatibility.

Customer charges, partner transport cost, internal driver payout and operational handling tariffs remain separate commercial authorities.

## 8. Implementation sequence

### Phase A — booking endpoint identity
1. Add nullable State/LGA endpoint columns and composite integrity constraints to parcel and ride bookings.
2. Populate them from the canonical booking assessment in the same serializable transaction.
3. Extend quote acceptance/revalidation, integration booking bridges and admin-created booking paths.
4. Add safe backfill diagnostics and a read-only reconciliation report.
5. Add tests for mismatched State/LGA pairs, missing mappings, idempotent replay and legacy records.

### Phase B — driver coverage
1. Add the additive LGA-based driver coverage model and migration.
2. Add repository/service/controller/validator/API support for driver coverage by LGA and service.
3. Add admin audit events and driver profile response compatibility.
4. Do not require LGA service activation when saving a driver's coverage preference.
5. Add tests for multiple LGAs, multiple services, effective windows and disabled coverage.

### Phase C — service-specific availability
1. Add service-specific driver availability while retaining profile-level online presence.
2. Validate driver and vehicle capabilities independently from geography.
3. Migrate driver app/API contracts and availability readiness.
4. Test a driver available for one service but unavailable for another.

### Phase D — dispatch and assignment consumers
1. Replace region-level coverage predicates with exact LGA/service predicates.
2. Keep service-region and LGA-service activation as independent dispatch predicates.
3. Audit parcel direct dispatch, ride dispatch, delivery-leg dispatch, hub-assisted dispatch, recovery/reassignment and admin assignment paths.
4. Preserve assignment, custody, payment, recovery and idempotency invariants.
5. Retain legacy coverage reads only behind an explicit compatibility policy and measurable removal criteria.

### Phase E — route/pricing separation
Perform a separate source audit and design review for directed LGA-service route availability and tariff endpoint identity. Do not change pricing models in the driver-coverage PR.

## 9. Required acceptance tests

- A driver may configure coverage in LGA A without gaining coverage in LGA B.
- A driver may cover Parcel Delivery in LGA A and Passenger Ride in LGA B independently.
- Saving driver coverage does not activate a service or region.
- Activating a service does not create driver coverage.
- Dispatch rejects an LGA without active service capability even when driver coverage exists.
- Dispatch rejects a driver without coverage even when the LGA service is active.
- Dispatch rejects mismatched booking endpoint State/LGA identities.
- Direct assignment requires the exact coverage at both required endpoints.
- Leg-based dispatch evaluates only the leg's required endpoint coverage.
- A driver's service-specific availability cannot leak into another service.
- Existing assignments, offers, custody handovers, payment state, recovery and payout records remain unchanged by the migration.
- All existing dispatch paths are tested, not only the parcel customer matching endpoint.

## 10. Explicit non-goals and safety

- No production migration or data mutation is authorized by this audit.
- No transaction/payment/ledger/settlement changes.
- No route-pricing model changes in the driver-coverage phase.
- No deletion or repurposing of `ServiceZone`, `DriverCoverage`, booking zone IDs or assignment history.
- No automatic conversion of existing driver coverage records without a reviewed mapping.
- No assumption that production is operational until the missing LGA activation migration is applied and verified through a controlled release.
