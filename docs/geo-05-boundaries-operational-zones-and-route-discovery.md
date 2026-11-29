# GEO-05 — Service boundaries, operational zones, and route discovery

**Status:** Architecture decision and implementation work breakdown documented. No runtime behavior or database schema changed by this document.
**Repositories:** `Olexxee/Logistic-Hub` (backend authority), `Olexxee/logistic-frontend` (Admin experience).
**Related contracts:** [GEO-04 service-zone readiness](geo-04-service-zone-readiness-audit.md), [GEO-03 coordinate resolution](geo-03-coordinate-based-service-zone-resolution.md) (if present), [SFW-04D pricing contract](sfw-04d-pricing-contract-and-workflow.md).

## 1. The core distinction

A **boundary** is a geographic polygon (or multipolygon) used to answer:

> Does this pickup or delivery coordinate fall inside this service zone?

A **service zone** is an operational and commercial coverage unit. It is the entity that the current system activates, associates with service availability, resolves from coordinates, and uses as an endpoint in directed route pricing.

A boundary does not, by itself:
- discover roads or road directions;
- create origin/destination pairs;
- create route availability records;
- create tariffs;
- prove driver, vehicle, hub, or partner capacity;
- imply that every location inside the polygon can be served.

Google Maps/geocoding can help turn an address or selected map point into coordinates and can provide road/directions information. That is a separate capability from polygon containment and tariff configuration.

## 2. Why a state-wide Osun boundary does not produce Ife routes

If one service zone has a polygon covering all of Osun State, and Ife lies inside that polygon, a coordinate in Ife resolves to that same Osun-wide service zone.

The current `LOCAL_DIRECT` pricing model is not a road-network route generator. It prices an explicit **directed service-zone pair**:

`origin service zone → destination service zone`

For example, a single Osun-wide zone produces the same zone identity for both an origin in Ife and a destination in Osogbo. That is a same-zone journey, not an Ife-to-Osogbo corridor in the current directed zone-pair model. The pricing UI also deliberately prevents selecting the same zone as both endpoints.

Therefore, the system cannot show all possible routes *inside* one large boundary simply because the polygon contains many towns or LGAs. The polygon answers geographic membership; it does not define internal pricing nodes.

## 3. Do zones have to match LGAs?

**No.** A service zone does not have to equal an LGA.

The current data model associates a zone with a state and optionally an LGA (`lgaId` is nullable). Boundary geometry is independently stored on the service zone. The service-zone creation/update logic checks that a supplied LGA belongs to the selected state; it does not require the polygon to equal the LGA boundary.

A zone may therefore represent:
- one LGA;
- part of an LGA;
- several adjacent communities;
- a town/city catchment;
- a larger operational area, potentially a whole state.

The correct size is determined by how operations, pickup/drop-off coverage, hubs, driver supply, and pricing need to be managed—not by administrative geography alone.

Do not create one zone per LGA by default. That can create unnecessary administrative overhead and a large tariff matrix. Equally, do not use one state-wide zone if the business needs separately priced or separately operated journeys between towns within that state.

## 4. Current overlap and hierarchy constraint

The current implementation treats active service zones as a flat set for coordinate resolution. GEO-03 fails closed when a coordinate matches multiple zones; GEO-04 reports/blocking overlaps for zones offering the same service.

This means we **cannot safely activate an Osun-wide parent zone and nested Ife/Osogbo child zones for the same service** under the current model. Their polygons overlap by design, and coordinate resolution would be ambiguous without an explicit hierarchy/precedence rule.

A future parent-region/child-zone model is possible, but it is a separate architecture change. It would require:
- an explicit parent/child relationship or distinct coverage-region entity;
- deterministic resolution precedence (for example, most-specific child zone, with a documented fallback);
- rules for gaps, shared borders, and overlapping children;
- consistent behavior in quote, booking, pricing, route availability, and admin readiness;
- migration and regression coverage.

Do not simulate hierarchy by allowing arbitrary overlapping active polygons.

## 5. Recommended operating model for the current platform

For the current flat-zone model, use **non-overlapping operational catchments**, not necessarily LGA-sized zones.

For an initial Osun rollout:
1. Decide the actual service footprint (which towns/communities are operationally supported).
2. Divide that footprint into operational catchments that need distinct serviceability or commercial treatment—for example, Ife catchment, Osogbo catchment, and Ilesa catchment, only if operations actually support them.
3. Draw each catchment as a valid, non-overlapping polygon. Boundaries may follow practical service coverage rather than exact LGA lines.
4. Associate an LGA where useful for administration/reporting, but do not treat the LGA as the polygon authority.
5. Configure parcel availability and activation for each zone.
6. Create only the directed corridors the business intends to serve and can price/operate. Configure the reverse direction separately when supported.
7. Add route tariffs for the applicable package categories and weight bands.
8. Validate real pickup/delivery points, quote resolution, route availability, and dispatch readiness before claiming the area is live.

A larger zone remains appropriate where all locations inside it share the same operating and pricing treatment and there is no need to price internal sub-area journeys separately.

## 6. What “all available routes within a boundary” should mean

There are three different capabilities; do not conflate them:

### A. Find whether an address/point is covered
Input: address, map pin, or coordinates.
Process: geocode/resolve coordinates, then test containment against active service-zone boundaries.
Output: matched zone, service eligibility, and any reason the point is not covered.

This is geographic coverage lookup, not route discovery.

### B. Show configured commercial routes
Input: active service zones.
Process: query explicit directed `PlatformRouteAvailability` records and matching published `PlatformRouteRate` records.
Output: origin zone → destination zone, supported package category/weight bands, tariff, and route state.

This is what the current platform route-pricing workspace is designed to manage. It only shows configured corridors, not every mathematically possible pair.

### C. Discover candidate journeys/road routes
Input: a selected origin location and destination location, or selected settlements/places within a coverage region.
Process: geocoding/Places lookup and a road-routing provider such as Google Maps Directions/Routes.
Output: candidate road path(s), distance, estimated travel time, and potentially alternative routes.

This is road-network discovery. It still does not make the journey commercially available. The resulting origin/destination must map to supported service zones and pass route availability, tariff, and operational checks.

## 7. Location and map capability direction

Use the map to make the service area useful to non-technical administrators:

- Allow an administrator to search for a town, community, landmark, or address and zoom to it.
- Allow map-pin selection to inspect coordinates and the resolved service zone.
- Show the containing service zone and its status when a point is selected.
- Allow an administrator to draw/edit operational catchment polygons.
- Display existing service-zone boundaries and conflict overlays while drawing.
- Show uncovered gaps and overlaps before save/activation.
- Keep geolocation optional; manual search and map selection must work without requesting the administrator's device location.

A map search or geocoding result is a location reference, not automatic permission to create a zone or enable a route. Do not persist a user's precise address merely to support this admin workflow. Store only the minimum operational data required and apply the existing privacy/data-retention policy.

## 8. Audit findings carried into implementation

The following findings from the source audit remain in scope:

1. **Activation readiness mismatch:** the readiness response currently calculates `zoneActivationReady` before inactive-zone activation-conflict checks. Its overlap analysis compares active zones with other active zones, so an inactive zone can be labelled ready even though the activation mutation rejects it for overlapping an active zone.
2. **Route availability overlap gap:** route-pricing eligibility currently checks active state, active geography, valid boundary, and effective parcel availability, but does not expose/check the same geographic conflict assessment. The backend availability mutation must remain authoritative; frontend filtering alone is insufficient.
3. **Free-text parcel category:** platform route tariff creation accepts an arbitrary string (2–80 characters). Before replacing this with a dropdown, trace the canonical package-category values through customer quote, booking, partner pricing, hub-assisted pricing, and integrations. Establish one shared catalogue/enum/registry; do not create a route-pricing-only category list.
4. **Workflow diagnostics:** Admin needs a single explanation of endpoint readiness, geographic conflicts, parcel availability, route availability, and tariff coverage, while keeping those operations separate.
5. **Mobile interaction:** replace long native zone option labels with a searchable selector/panel that separates zone identity, location, activation state, boundary validity, and route eligibility. Keep floating controls from obscuring form actions.

### Important correction to the existing GEO-04 contract

GEO-04 documentation says overlap is a blocking activation issue. The inspected implementation does reject activation when the candidate overlaps an active service zone, but `listReadiness()` does not currently apply that same test to inactive candidates when setting `zoneActivationReady`. Treat the documented behavior as the intended contract and fix the implementation to match it. Do not treat the current readiness output as reliable for inactive-zone overlap until that correction is implemented and tested.

## 9. Work split

Work can proceed in parallel after agreeing on the shared API contract. Backend geographic eligibility is the source of truth; frontend must not reimplement polygon intersection as its authority.

| Workstream | Owner area | Deliverables | Acceptance criteria |
|---|---|---|---|
| A. Geographic readiness and overlap | Backend — GEO | One reusable serviceability/overlap assessment used by readiness, activation, boundary edits, and route-availability mutation; conflict zone details and blocker codes | Inactive candidate overlapping an active same-service zone is not reported activation-ready; activation and readiness agree; transaction/race behavior is covered |
| B. Route availability and pricing eligibility | Backend — PRICING | Route options expose endpoint eligibility and conflict reasons; availability enablement checks both endpoints through shared GEO assessment; tariff publish revalidates endpoints | Draft tariff remains possible for valid inactive zones; availability/publish fail closed for conflicts or invalid endpoints; no cross-engine pricing fallback |
| C. Canonical parcel categories | Backend — DOMAIN + frontend consumer | Trace existing package-category values; define shared canonical catalogue and display labels; expose a read endpoint or shared typed contract as appropriate | Quotes, bookings, LOCAL_DIRECT, HUB_ASSISTED, END_TO_END and integrations use compatible canonical values; invalid categories rejected |
| D. Admin service-area and map UX | Frontend — SERVICE AREAS | Search places, map-pin inspection, clearer catchment drawing, existing-zone/conflict overlays, readiness reasons, manual location workflow | Admin can identify where a zone applies, see conflicts before save/activation, and use the map without device geolocation |
| E. Admin route-pricing UX | Frontend — PRICING | Searchable zone picker; eligibility badges/reasons; route setup summary; canonical category selector; responsive layout | Draft-only vs route-eligible states are explicit; no arbitrary category entry; mobile form actions remain visible |
| F. Verification and rollout | QA / shared | API contract tests, polygon fixtures, route lifecycle tests, UI regression, staging data review | CI passes; readiness matches activation; representative Ife/Osogbo points resolve to expected zones; no production activation performed as part of testing |

### Dependency order

- A establishes the authoritative geographic assessment.
- B consumes A.
- C can be investigated in parallel, but UI integration waits for the canonical category contract.
- D consumes A's conflict/readiness response.
- E consumes B's route eligibility and C's category catalogue.
- F verifies all workstreams together.

## 10. Explicit decisions and non-decisions

**Decisions for the current implementation**
- A service-zone polygon represents an operational catchment, not automatically an LGA.
- Zones in the current flat model must not overlap when simultaneously active for the same service.
- A directed route is an explicit service-zone pair; it is not inferred from a polygon.
- Map search/geocoding, polygon containment, road routing, route availability, tariff pricing, and dispatch capacity are distinct capabilities.
- Use non-overlapping operational catchments for the current Osun rollout unless/until a hierarchy model is designed.

**Not decided yet**
- The exact number and names of Osun operational catchments.
- Whether future nested coverage requires a separate parent coverage-region entity or a service-zone hierarchy.
- Which Google Maps APIs/products and billing limits will be used for place search and road-route alternatives.
- Whether candidate corridors should be suggested from demand/settlement data or entered manually by operations.

Do not create or activate additional production zones, alter existing boundaries, or publish tariffs as part of this documentation decision.


## 11. Confirmed product direction — retain zone-to-zone routing

**Decision confirmed:** Continue with the existing service-zone and directed zone-to-zone routing model. Do not introduce parent/child geographic regions, nested-zone precedence, or a new route-discovery pricing model as part of this work.

A service zone can offer **multiple service types**. A zone is the geographic coverage unit; service availability is configured per zone and service type. For example, the same Ife service zone may offer parcel delivery and other supported services when the operational prerequisites for each service are met. Enabling one service must not implicitly enable every other service.

The route-pricing model remains:
- Resolve an origin coordinate to its service zone.
- Resolve a destination coordinate to its service zone.
- Select the applicable service/pricing engine.
- For `LOCAL_DIRECT`, assess the explicit directed origin-zone → destination-zone corridor and its matching tariff.
- Keep reverse-direction pricing explicit.
- Keep `HUB_ASSISTED` and `END_TO_END` on their existing separate pricing contracts.

A boundary covering a broad area is still valid when that entire area is intended to behave as one service zone. It will not create internal route pairs between towns contained by that same zone. If internal journeys need separate origin/destination pricing, those locations must be represented by distinct non-overlapping service zones under the current model.

### Scope clarification

The work documented in GEO-05 is limited to making the current model correct and easier to operate:
- Correct overlap/readiness consistency.
- Reuse geographic eligibility checks across activation and route availability.
- Preserve multiple service types per zone and validate readiness independently per service.
- Improve route-zone selection and explain eligibility.
- Establish canonical parcel categories after tracing existing package/booking values.
- Improve map search, point inspection, boundary drawing, and conflict feedback without introducing nested-zone semantics.

**Out of scope for this implementation:**
- Parent-region/child-zone hierarchy.
- Allowing nested active polygons for the same service.
- Automatic generation of every possible road route inside a polygon.
- Replacing zone-to-zone pricing with address-to-address or road-distance pricing.
- Automatically creating service zones from geocoded places.

### Updated work split

| Workstream | Scope | Acceptance criteria |
|---|---|---|
| A. GEO readiness correctness | Evaluate activation conflicts for inactive candidates; return blocker codes and conflicting zone details; apply checks per service type | Readiness and activation agree for each service; same-service overlap is blocked; different service types are assessed independently where the existing model permits |
| B. Route eligibility | Reuse the authoritative GEO checks when enabling route availability and publishing tariffs | Both endpoints must be eligible for the relevant service; draft tariff preparation remains possible for valid inactive zones; directed route semantics are unchanged |
| C. Package category contract | Trace and unify existing package-category values across quotes, bookings, pricing engines, and integrations | Route tariffs use the same canonical category values as the parcel/quote domain |
| D. Service-area admin UX | Improve place search, map inspection, polygon drawing, and pre-save/pre-activation conflict feedback | Admin can understand which locations a zone covers and which service is blocked, without device geolocation |
| E. Route-pricing admin UX | Searchable zone selectors, service/category context, eligibility reasons, and mobile layout | Admin can configure explicit zone-to-zone corridors without guessing category strings or endpoint eligibility |
| F. Verification | Test multi-service zones, per-service overlaps, activation/readiness parity, route availability, tariff lifecycle, and UI regressions | CI passes; existing pricing-engine boundaries remain intact; no production boundary or activation changes without approval |

### Service-type overlap rule

Overlap must be assessed in the context of the service being activated or offered. Two zones overlapping geographically is not automatically a conflict if they offer different service types and the coordinate resolver can unambiguously resolve the requested service. For the **same service type**, overlapping active zones remain blocked under the current flat-zone resolution model.

The implementation must confirm that coordinate resolution is service-aware before relaxing any overlap rule. If it is not, retain the current conservative rule until resolution can safely distinguish service types. Do not weaken overlap protection based on this product decision alone.

## 12. Source reconciliation — GEO-06

This addendum supersedes earlier statements in this document where they conflict with the current implementation.

- Parcel coordinate resolution already supports one narrow precedence rule: a same-State LGA-specific zone overrides a containing state-wide fallback. This does not introduce a general parent/child hierarchy. Same-level, cross-State and non-contained overlaps remain fail-closed. See [GEO-08](geo-03-coordinate-service-zone-resolution.md).
- The Admin readiness implementation now checks inactive candidates against active same-service zones before finalizing `zoneActivationReady`. The older warning in Section 8 that readiness omitted this check is stale.
- Directed route availability had a separate mismatch: it rejected every overlap, including the permitted LGA/state-wide fallback. GEO-06 aligns route activation with the existing shared precedence rule while retaining same-level and cross-State overlap rejection.
- Service availability is standardized to the half-open interval `[startsAt, endsAt)`. An availability ending at the current instant is expired, not effective.
- Parcel booking draft creation, geographic serviceability, directed route availability, published tariff coverage, quote acceptance and dispatch readiness remain separate gates.

See [GEO-06 — Parcel service coverage activation and booking consistency](geo-06-parcel-service-coverage-activation-and-booking.md) for the source audit, implementation scope and verification requirements.
