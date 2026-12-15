# CUS-02B — Public Hub Discovery Backend Audit

**Status:** Backend public eligibility/admin configuration merged in PR #226; database-ranked nearby discovery is implemented in the current backend increment; frontend Explore remains pending.
**Scope:** Customer-facing discovery of parcel hubs and service coverage.
**Repositories:** `Olexxee/Logistic-Hub` and `Olexxee/logistic-frontend`
**Parent blueprint:** Frontend `docs/customer-dashboard-explore-blueprint-cus-02.md`

## 1. Audit conclusion

The backend has a useful public hub directory, but it is not yet a safe customer discovery contract. It currently treats an internally `ACTIVE` hub in an active parcel-enabled service zone as publicly discoverable. That is too broad.

The customer feature must not infer public access from hub operational status. A hub may be operational for custody and dispatch without accepting walk-in parcel drop-offs or customer collections. Those capabilities must be explicitly configured and exposed independently.

## 2. Source-verified current behavior

### Public hub endpoint

Mounted at `GET /api/v1/hub-points` through `src/modules/hub-points/hub-points.routes.js`. This is the existing operational directory used by the admin frontend; its contract must remain backward-compatible. Customer-facing discovery is exposed separately at `GET /api/v1/hub-points/discover`.

- Public/unauthenticated route.
- Query filters: `countryCode` (defaults to NG), `stateCode`, `lgaName`, `serviceZoneId`, text `q`, cursor and limit (1–50, default 20).
- Service hard-codes `PARCEL_DELIVERY` availability.
- Includes hubs with `HubPoint.status = ACTIVE`, active service zone/state/country, and currently effective enabled parcel availability.
- Cursor order is hub name then ID, not geographic distance.
- No latitude/longitude, radius or distance ordering.
- Serializer returns ID, name, address, coordinates, openingHours, acceptedParcelTypes and geography/service-zone labels.
- Serializer does not establish whether the location accepts customer drop-off, customer collection, or either.
- It does not calculate whether the hub is currently open, whether a temporary closure exists, or whether capacity is available.
- It does not filter partner-owned hubs against the partner's current status/verification state.
- OpenAPI response documentation must be checked against the serializer before frontend types are treated as authoritative; the existing documented schema was previously found to omit emitted fields.

### Service zones

Mounted at `GET /api/v1/service-zones`.

- Public endpoint returns active zones in active geography with currently effective service availability.
- Supports country, state, LGA and service-type filters.
- Does not return polygon geometry.
- A listed zone is not proof that a nearby public customer hub exists.
- Booking-time coordinate-to-zone validation remains authoritative.

### Hub model and admin controls

The current `HubPoint` model includes operational status, partner relation, service-zone relation, coordinates, openingHours, acceptedParcelTypes and capacityConfig. It does not have explicit public discoverability or customer action capabilities.

Admin create/update schemas allow the existing operational fields, but no separate public access configuration.

**Correction to older audit material:** the current main Prisma schema does contain `HubApplication`, linked to a partner, applicant, service zone and an optional created HubPoint. Older statements that no HubApplication model exists are stale and must not be reused as current facts.

## 3. Risks if the current endpoint is used unchanged

1. Internal operational hubs could be advertised as walk-in locations without approval.
2. Customers could be sent to a hub that cannot accept drop-offs or collections.
3. A partner-owned hub could remain discoverable after its partner becomes suspended or unverified.
4. A hub can be shown as open based on static hours even during a temporary closure.
5. Alphabetical pagination cannot answer “closest to me” and cannot reliably support distance-based sorting.
6. Customer UI could incorrectly equate service-zone coverage with a usable public hub.
7. Capacity configuration is operational configuration, not a live customer-facing capacity signal; it must not be presented as real-time availability.

## 4. CUS-02B product and API decisions

### 4.1 First release scope

- Parcel hub discovery only.
- Do not expose passenger ride hubs or imply passenger rides are bookable through this feature.
- Keep service-zone coverage and physical hub discovery as separate results and separate explanations.
- Preserve the existing public directory for compatibility only if needed by current consumers; add explicit customer-discovery eligibility rather than silently broadening its meaning.

### 4.2 Explicit public service configuration

Introduce a service-scoped public configuration (proposed model: `HubPublicService`) uniquely keyed by hub and service type.

For the first release, configure `PARCEL_DELIVERY` with at least:

- `isDiscoverable`: explicit opt-in; defaults false.
- `acceptsDropOff`: independent boolean; defaults false.
- `supportsCollection`: independent boolean; defaults false.
- Optional customer-facing instructions and a public notice.
- Temporary unavailability with bounded start/end timestamps and a customer-safe notice.

Do not make a hub public merely because its status is ACTIVE. A public listing must require:
- Hub status ACTIVE.
- Explicit service-scoped discoverability.
- At least one enabled customer action (drop-off or collection).
- Active service zone, state and country.
- Currently effective service-zone availability for the requested service.
- For partner-owned hubs, an active and verified partner.
- No applicable temporary service closure.

Admin configuration changes must be audited. Public customer projections must never include operator phone, internal capacity, staffing, membership, partner commercial data or internal notes.

### 4.3 Operating hours and availability

- Keep published opening hours distinct from service-zone availability and temporary closure.
- Return opening hours as published data; do not label a hub “Open now” until timezone and clock semantics are explicitly defined and tested.
- Return a clear customer availability state (for example `AVAILABLE`, `OUTSIDE_HOURS`, `TEMPORARILY_UNAVAILABLE`) only when backend evidence supports it.
- Do not infer live capacity from `capacityConfig.maxParcels`. If no reliable live capacity signal exists, omit capacity claims and allow the hub to be discovered while clearly stating that acceptance is confirmed at the counter/booking step.
- Temporary closure timestamps must be validated and bounded; customer notice must be sanitized and must not leak internal operational reasons.

### 4.4 Nearby search and pagination

Add optional coordinate-based discovery:
- Latitude and longitude must be supplied together.
- Validate coordinate ranges.
- Bound the maximum radius (proposed maximum 50 km initially; confirm against expected operating geography).
- Sort by computed distance, then stable hub ID.
- Return distance in metres only when a valid search point was supplied.
- Use a cursor tied to the active sort mode and last distance/ID so pagination is stable.
- Retain state/LGA/service-zone/text filters.
- Do not trust a browser-reported coordinate as proof of booking eligibility.

Use a database-side distance calculation and filtering/order before pagination. Do not fetch every hub and sort in application memory. Confirm available PostgreSQL capabilities before choosing a spatial extension; a PostGIS dependency must not be introduced without verifying the target Render/Prisma PostgreSQL environment and migration support.

### 4.5 Public API projection

Create a dedicated customer-discovery response contract. Return only:
- hub ID, display name and customer-facing address;
- coordinates and computed distance when requested;
- state/LGA/service-zone labels;
- accepted parcel types;
- explicit drop-off and collection capabilities;
- published opening hours;
- customer instructions and public notice;
- customer-facing availability state and relevant timestamps.

Do not return raw Prisma models.

### 4.6 Service-zone discovery

Keep the existing geography endpoint conceptually separate. The first release can present state/LGA-level coverage using its current contract. Do not draw polygon overlays or claim exact boundary coverage because the public endpoint does not currently return geometry. Booking submission remains the authoritative coverage check.

## 5. Implementation sequence

### Implementation progress (2026-11-17)

**CUS-02B1A — explicit public parcel-service eligibility (PR #226):**
- Added `HubPublicService`, uniquely scoped to hub and service type; all customer-facing flags default off.
- Added ADMIN-only read/update endpoints with operational audit events.
- Added independent drop-off and collection flags, customer instructions/notices, and validated temporary closure windows.
- New `GET /api/v1/hub-points/discover` requires explicit opt-in, at least one customer action, active hub and geography, effective parcel availability, active/verified partner ownership when applicable, and no active closure. Existing `GET /api/v1/hub-points` retains its operational directory semantics.
- Public response projection includes only customer-facing action flags/instructions/notices.
- Added schema validation and a PostgreSQL integration scenario proving a hub remains hidden before opt-in.

**CUS-02B2 backend nearby-search increment (current PR):** paired coordinate validation, a 10 km default radius (50 km hard maximum), PostgreSQL Haversine distance filtering/order before LIMIT, distance-in-metres response values, and opaque cursors bound to origin, radius and active filters. Searches without coordinates retain the existing alphabetical order and ID cursor. Frontend Explore remains pending.

## 6. Implementation sequence

### CUS-02B1 — Backend public hub contract
1. Confirm database spatial capabilities and deployment compatibility.
2. Add the service-scoped public hub configuration model and migration.
3. Add Admin create/update/read support with audit events and validation.
4. Add customer discovery query validation, including paired coordinates and bounded radius. **Implemented in current backend increment.**
5. Implement DB-side distance filtering, ordering and stable cursor pagination. **Implemented with PostgreSQL Haversine SQL and filter-bound cursor.**
6. Enforce hub, zone, geography, partner and public-service eligibility in the repository query. **Preserved in the nearby SQL query.**
7. Add customer-safe response serialization and OpenAPI parity. **Distance is added only for coordinate-based results.**
8. Add unit, route, migration and PostgreSQL integration tests. **Nearby validation and SQL ordering have unit coverage; final PR CI remains the merge gate.**

### CUS-02B2 — Customer Explore interface
1. Add a customer-only `/customer/explore` route and navigation entry.
2. Build manual region search first; request browser location only after explicit customer action.
3. Add list-first nearby hub results with map as a secondary representation.
4. Add hub detail view with explicit drop-off/collection capabilities, hours, notices and directions.
5. Add service-zone coverage explanation without claiming polygon precision.
6. Reuse the existing customer design tokens and mobile navigation patterns.

### CUS-02B3 — Acceptance
- Internal ACTIVE hub without public configuration is never returned.
- Discoverable hub with no customer action is never returned.
- Drop-off-only and collection-only hubs are represented independently.
- Suspended/unverified partner-owned hubs are excluded.
- Inactive zone/geography or expired service availability excludes the hub.
- Temporary closure is reflected correctly.
- Nearby ordering and cursor pagination remain stable and database-side.
- Missing/denied location does not block manual state/LGA search.
- Customer cannot use discovery to bypass booking-time serviceability validation.
- Cross-customer and operational data are not exposed.
- Verify desktop/mobile layout, keyboard navigation, loading, empty, error and retry states.

## 7. Explicit non-goals

- No passenger ride discovery or booking.
- No public driver directory or live driver tracking.
- No customer reservation of hub capacity unless a separate capacity contract is designed.
- No hub custody, dispatch, partner assignment or operational controls in the customer workspace.
- No public display of partner rates, commission or internal performance.
- No polygon map until an approved public geometry contract exists.
- No promise that a listed hub guarantees a parcel can be accepted; booking/acceptance and operational checks remain authoritative.

## 8. Merge and rollout gates

- Backend schema/OpenAPI/route/integration CI must pass on the final PR head.
- Frontend typecheck and production build must pass on the final PR head.
- Backend changes must be merged and deployed before the Explore frontend is released.
- Vercel preview is not a merge gate when it fails solely because of the known build-rate-limit restriction.
- Do not claim staging or visual acceptance until those checks have actually been performed.

---

## 9. Service-region dependency boundary — 15 December 2026

Current hub application, registration and discovery are State-zone anchored:
- applications and admin registration require an active `ServiceZone`;
- hub discovery requires active region-level Parcel Delivery availability;
- the hub's LGA is resolved from coordinates for some discovery filters, not stored as the authoritative operational endpoint;
- hub-assisted route planning selects hubs by State zone and stores State-zone IDs in route legs.

The target is to retain the hub's independent application, verification, operator membership, capacity, public service and custody lifecycles while assigning each hub an explicit canonical LGA. Hub discovery and route planning should require an eligible LGA-service activation for the relevant operation. Hub readiness must not block region activation or service activation.

Custody and additional hub operations remain runtime requirements: active hub, correct delivery-leg association, active operator membership and confirmed intake must continue to gate operational actions.

See [the service-region/LGA capability topology audit](engineering/service-region-lga-service-capability-topology-audit.md).
