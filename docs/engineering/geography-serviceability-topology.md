# Geography and serviceability topology

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Scope:** Canonical administrative geography, operational service zones, coordinate resolution, service availability, route readiness and hub activation  
**Mode:** Read-only source audit; documentation only

## 1. Executive summary

The geography subsystem contains two different polygon systems with different purposes:

1. **Canonical administrative boundaries** identify a coordinate's Nigerian State and LGA using a verified nationwide snapshot or explicitly enabled provisional operational scopes.
2. **Operational service-zone boundaries** determine whether Logistic Hub serves a coordinate for a particular service.

They are not interchangeable. A GRID3/OSGOF/administrative polygon is not automatically a service zone, and a service-zone polygon must be contained within its mapped canonical State or LGA boundary.

The serviceability chain is:

`canonical State/LGA identity → service-zone identity and geometry → active service availability → directed route availability → applicable tariff/rate → executor coverage/readiness`.

Hub activation adds another branch: an active parcel service zone, hub point inside that zone, verified partner where applicable, active verified manager, operational details, opening hours, accepted parcel types and capacity configuration.

**Important operational distinction:** activating a parcel service zone does not require a corridor tariff. The code explicitly keeps parcel corridor pricing separate from zone activation. A zone can be active and serviceable while a particular origin→destination corridor remains unavailable or unpriced. Driver coverage is also reported separately from zone booking readiness.

**High-blast-radius risk:** coordinate resolution prepares every active service zone currently offering the service. If any one of those zones has an invalid non-null boundary, preparation fails before testing the requested point. An unrelated invalid active zone can therefore make coordinate resolution fail for all routes in that service's active-zone set. Activation guards are designed to prevent this state, but legacy/imported production records must be audited because the failure scope is global.

No application code or production data was changed.

## 2. Geography aggregate layers

| Layer | Aggregate / source | Purpose | Must not be confused with |
|---|---|---|---|
| Country / State / LGA | Canonical administrative tables | Stable administrative identity and hierarchy | Commercial coverage |
| Administrative boundary dataset | Dataset, features, State/LGA mappings, verification report and operational scopes | Coordinate-to-State/LGA resolution and provenance | Operational service-zone polygon |
| ServiceZone | State/LGA link, service-zone code, active flag and GeoJSON boundary | Operational coverage area | Canonical LGA boundary |
| ServiceAvailability | Service type, enabled flag and effective window | Whether a service is currently offered in a zone | Directed corridor availability |
| PlatformRouteAvailability | Origin zone, destination zone, service and effective window | Directed corridor permission | Zone-level service availability |
| PlatformRouteRate / PlatformOperationalTariff / PartnerRate | Commercial rules | Pricing for a route, leg or partner | Geographic coverage itself |
| HubPoint | Point coordinates, service-zone link, status and operational details | Physical custody/execution node | Service zone or LGA |
| DriverCoverage / PartnerAgreement | Executor coverage and contractual eligibility | Whether an eligible executor can serve the route | Customer route availability |

## 3. Canonical administrative coordinate resolution

`nigeria-administrative-coordinate-resolution.js` prepares an immutable resolver from an operational administrative snapshot.

It validates:
- dataset identity and canonical snapshot key;
- State and LGA feature geometry;
- one-to-one feature-to-canonical mapping constraints;
- LGA-to-State hierarchy consistency;
- source/provenance identity; and
- the operational mode of the snapshot.

The operational snapshot loader prefers a verified nationwide dataset with verification evidence. If that is unavailable, it can load a pending dataset only when explicitly enabled operational scopes exist. The resolver reports `VERIFIED` or `PROVISIONAL_SCOPED`; provisional coverage is scoped, not an implicit nationwide approval.

A WGS84 coordinate is resolved against both State and LGA polygons. The resolver does not trust feature ordering:
- no match → administrative boundary not found;
- multiple State or LGA matches → ambiguous;
- a resolved LGA whose parent State contradicts the State polygon → hierarchy error;
- one unambiguous State and LGA → resolved identity with feature and dataset provenance.

A coordinate on a shared administrative boundary can be ambiguous. This is intentional: the system must not choose one LGA based on array order.

## 4. Operational service-zone resolution

### 4.1 Point-in-zone selection

`service-zone-resolution.js` prepares currently serviceable zone polygons and resolves a coordinate against them. Only active zones with effective service availability are loaded by the parcel resolver.

Selection behavior:
- no containing polygon → outside active service coverage;
- one containing polygon → resolve it;
- multiple containing polygons in different States or otherwise ambiguous scopes → reject as ambiguous;
- permitted nested statewide + LGA-specific coverage → prefer the LGA-specific zone;
- more than one competing LGA-specific match → reject as ambiguous.

A point classified on the service-zone polygon boundary is treated as inside that service zone. Administrative shared-boundary ambiguity is a separate check and may still reject the coordinate.

### 4.2 Parcel booking validation

`resolveParcelServiceZonesByCoordinates` performs the following checks:

1. Load all active Nigerian parcel service zones whose State/country are active and parcel availability is effective.
2. Validate and prepare the service-zone boundaries.
3. Resolve pickup and destination coordinates against the operational zone polygons.
4. Reject invalid boundaries, ambiguous overlaps or coordinates outside active parcel zones.
5. Require supplied service-zone hints to equal the server-resolved zones.
6. Load the operational canonical administrative boundary snapshot.
7. Resolve both coordinates to one canonical State and LGA.
8. Require the service zone's State to match the coordinate's State.
9. If the service zone is LGA-specific, require its LGA to match the coordinate's LGA and its entire polygon to be contained by that canonical LGA polygon.
10. Persist the canonical State/LGA and source provenance in the location assessment.

`assertParcelServiceableZoneIds` separately verifies that both supplied endpoint zones remain active, their State/country are active, and parcel availability is effective. This is not a substitute for coordinate resolution or directed route pricing.

Ride location assessment uses the shared service-zone resolver and canonical administrative engine but applies ride-specific service availability and error semantics.

### 4.3 Global invalid-boundary blast radius

`prepareServiceZoneBoundaries` returns `invalid-boundary` as soon as it encounters any active zone with an invalid non-null polygon. `resolveParcelServiceZonesByCoordinates` and the booking location assessment prepare the complete active parcel-zone set before resolving pickup/destination. They do not isolate invalid unrelated zones from the requested route.

Consequently, one malformed active zone can make unrelated pickup/destination pairs fail with a generic service-zone boundary error. This is fail-closed behavior, but it creates a large blast radius.

Required operational controls:
- run a pre-activation and scheduled audit for every active service zone;
- detect invalid/missing geometry before it reaches the resolver;
- expose the offending zone ID/code in operational diagnostics;
- test whether an unrelated invalid active zone should block all routes or whether invalid zones should be excluded/quarantined while valid zones remain usable;
- never silently skip an invalid zone that overlaps the requested point or could create ambiguity.

## 5. Service-zone activation and readiness

### 5.1 Creation and activation

A service zone is created inactive. Creation requires an active State/country; an optional LGA must belong to that State. The service cannot be created active in one operation.

Activation requires at least one enabled service type with an effective availability window. For each enabled service, the activation check requires:
- valid saved GeoJSON boundary;
- effective service availability;
- for parcel delivery, a verified canonical administrative snapshot or explicitly enabled provisional State scope;
- entire service-zone polygon contained by its canonical LGA boundary (LGA-specific) or State boundary (State-wide);
- no disallowed overlap with another currently serviceable zone.

Permitted nested overlap is limited to the policy where an LGA-specific service zone overrides a containing State-wide zone in the same State. Same-level, cross-State or non-contained overlap is not permitted.

Changing a zone's LGA is blocked while active hubs exist. Deactivating a zone is blocked while active hubs exist. Disabling or scheduling parcel availability outside its effective window is also blocked while active hubs exist.

### 5.2 Parcel activation does not require corridor pricing

The activation service explicitly sets `corridorTariffRequiredForActivation: false` for parcel delivery. A parcel zone can be activated after geography/boundary/availability/overlap requirements pass even when no directed `PlatformRouteRate` exists.

For other service types, the activation path retains the effective `PricingRule` prerequisite.

This distinction is essential:
- **Zone activation** means the area can offer the service.
- **Directed route availability** means a specific origin→destination corridor is enabled.
- **Route pricing** means a current tariff/rate can price that corridor.
- **Dispatch coverage** means an eligible driver or partner can execute it.

Passing one does not imply the others.

### 5.3 Readiness response semantics

The zone readiness endpoint reports separate fields:
- `bookingReady`: zone-level blockers are clear (active zone/geography, valid boundary, canonical containment and effective service availability; plus legacy pricing where required for non-parcel services);
- `corridorPricingConfigured` / corridor breakdown: whether directed parcel route availability has matching effective tariff coverage;
- `dispatchCoverageConfigured`: whether enabled driver coverage exists;
- overlap warnings: blocking when both overlapping zones currently offer the service, warning when at least one is not currently available.

For parcel delivery, `bookingReady` does not mean every outbound/inbound corridor is priced, and it does not mean a driver is available. Operations must read the corridor and dispatch fields separately.

## 6. Hub activation prerequisites

Hub creation requires:
- selected service zone exists, is active and belongs to active State/country;
- service-zone boundary is valid;
- hub coordinates fall inside or on the service-zone boundary;
- partner-owned hub's partner is active and verified.

A new hub starts `PENDING`. Activation requires:
- valid current service-zone boundary and hub point still inside it;
- active/verified owning partner where applicable;
- at least one active verified MANAGER membership;
- active service zone, State and country;
- effective parcel-delivery availability in the service zone; and
- verified operational details, valid opening hours for all weekdays, accepted parcel types and valid capacity configuration.

Hub status transitions are forward-constrained:
`PENDING → ACTIVE / SUSPENDED / CLOSED`,
`ACTIVE → SUSPENDED / CLOSED`,
`SUSPENDED → ACTIVE / CLOSED`,
`CLOSED → CLOSED`.

A hub cannot be closed while it has non-terminal delivery legs, received/exception intakes, pending handovers or open operational cases. Active hubs must be suspended before their service zone is deactivated or parcel availability is disabled.

## 7. Effective-time semantics

Service availability uses half-open intervals:

`[startsAt, endsAt)`

The shared `isServiceAvailabilityEffective` helper requires `startsAt <= now` and `endsAt > now`. A service is inactive at the exact end timestamp.

Hub activation, driver `setAvailability`, and `activeServiceZoneWhere` in dispatch eligibility currently use `endsAt >= now`, making their exact-end boundary inclusive while the shared service-availability helper uses `endsAt > now`. At the exact end instant, a hub or driver coverage check can pass while booking coordinate resolution treats the zone as unavailable. Align these predicates with the shared half-open helper and add exact-boundary tests.

## 8. Candidate prerequisite DAG

| Rank | Prerequisite | Enables |
|---:|---|---|
| 0 | Canonical administrative dataset, valid State/LGA mappings and hierarchy | State/LGA coordinate identity |
| 1 | Service-zone State/LGA identity matches canonical point resolution | Operational zone assignment |
| 2 | Valid service-zone polygon contained by canonical State/LGA boundary | Zone geometry trust |
| 3 | Active State/country and effective service availability | Zone-level service activation |
| 4 | No disallowed overlap; nested LGA override policy satisfied | Unambiguous point-to-zone resolution |
| 5 | Active origin and destination zones | Route endpoint eligibility |
| 6 | Directed origin→destination availability | Corridor permission |
| 7 | Matching effective platform tariff or verified partner rate | Commercial quote |
| 8 | Eligible hubs/partner agreement/driver coverage and package constraints | Executor readiness |
| 9 | Accepted quote snapshot and materialized delivery legs | Dispatch |
| 10 | Accepted assignment, required payment and custody prerequisites | Execution |

Hub activation is a separate branch after zone activation: hub point containment + partner verification + active manager + operational details/capacity → hub ACTIVE → hub-assisted route eligibility.

Canonical boundary verification is not itself an operational service-zone activation. It supplies the administrative identity/containment prerequisite used by zone activation and booking coordinate resolution.

## 9. Findings and next actions

1. **High blast-radius risk — invalid active service-zone polygon.** One invalid non-null boundary in the active service-zone set can fail coordinate resolution before the requested point is evaluated. Add diagnostics and decide whether invalid zones should be quarantined individually or fail the whole service.
2. **Medium — readiness labels can be misread.** Zone `bookingReady`, corridor tariff readiness and dispatch coverage are separate dimensions. Keep them separate in admin UI and operational runbooks.
3. **Low — exact-end availability mismatch.** Hub activation uses inclusive `endsAt >= now`; shared service availability is half-open and uses `endsAt > now`.
4. **High operational dependency — canonical mapping and service-zone polygon are different datasets.** Keep crosswalk approval/provisional scope, canonical boundary evidence and operational service-zone geometry independently versioned and auditable.
5. **Preserve directed route semantics.** A zone being active does not imply the reverse corridor is available or priced.

The audit inspected current resolver, service-zone admin, hub activation, route pricing and schema source. It did not query production active zones, polygons, availability windows, hubs or tariffs and did not run tests.

---

## 8. 15 December 2026 topology correction — State region vs LGA service capability

The earlier sections describe the geography/activation contract as audited on 1 December 2026. The current implementation at `9004cdd66c41c9949a060756cceab8760895ba2b` has since moved to a State-level-only administration flow. Do not use the earlier §5 activation description as a statement of current behaviour without checking the current source.

Current source facts:
- Admin creation is State-only and writes `STATE_WIDE`, `lgaId: null`, `boundaryGeoJson: null`, and `isActive: false`.
- The admin readiness response hardcodes `coverageScope: STATE_WIDE` and lists all State LGAs as included.
- Region activation still requires at least one enabled service. Applicable service types also require effective `PricingRule` configuration.
- The current activation helper returns `boundaryStatus: NOT_REQUIRED`; it does not perform the canonical polygon-containment checks described in the earlier section.
- Parcel and ride booking assessment resolves canonical State/LGA identity but currently calls a State-level service-zone resolver. Its single-zone shortcut does not enforce selected-LGA membership.

The target architecture is now: activate the State region first; explicitly select LGAs; activate services independently per selected LGA; then configure driver coverage; configure routes and pricing separately. Region activation must not require service, driver, hub, route or pricing configuration.

See [Service region, LGA service capability and operations topology audit](service-region-lga-service-capability-topology-audit.md) for the current dependency matrix, source evidence, proposed ownership boundaries and migration sequence.

---

## 9. Hub and route consumers — 15 December 2026 audit

The current hub lifecycle is anchored to State-level `ServiceZone`:
- Hub applications require an active service zone and approval creates a pending HubPoint with that same zone ID.
- Admin registration requires an active State zone; source comments state that GPS-to-State/LGA resolution is deferred to booking/discovery.
- Hub discovery checks active zone and effective Parcel Delivery availability. LGA-name filtering is derived by resolving hub coordinates, but the hub record itself is not explicitly assigned to that LGA.
- Hub-assisted route planning selects and validates hubs by State zone ID and pins zone/hub IDs into route snapshots.
- Hub intake, additional operations and custody correctly depend on active hub membership, delivery-leg association and confirmed intake; these are execution controls, not region activation prerequisites.

Target: preserve hub verification, operator, capacity, public-service and custody lifecycles independently. Add explicit canonical LGA identity and make hub eligibility depend on the exact LGA-service assignment at discovery/route execution. Do not require hub readiness to activate a State region or enable a service in an LGA.

The current frontend Hub Lifecycle page also filters registration zones to active, boundary-valid, Parcel-enabled zones. That requirement belongs to hub registration eligibility, not region activation; its exact policy should be reassessed when hubs become LGA-aware.

See [the service-region/LGA capability audit](service-region-lga-service-capability-topology-audit.md).
