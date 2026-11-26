# GEO-09 — Shared Geographic Intelligence Architecture

**Status:** GEO-09A architecture documented; GEO-09B internal resolver implementation added on the feature branch. Local/runtime verification remains outstanding.
**Branch:** `feat/shared-geographic-intelligence`
**Scope:** Establish one reusable, server-authoritative location-resolution capability and the contracts consumed by address, serviceability, hub, partner, route, pricing, booking and dispatch workflows.
**Change class:** Architecture and API contract documentation only. This slice does not change runtime behavior, database schema, booking decisions, tariffs, service activation or production data.

## 1. Problem statement

Logistic Hub currently has several location-related capabilities, but they answer different questions:

- Maps/Places helps a user discover an address and obtain coordinates.
- Canonical administrative boundaries determine which verified State and LGA contain a coordinate.
- Service-zone polygons and service availability determine whether a particular service is operationally available at a point.
- Hub, partner, route and pricing modules apply their own operational and commercial constraints.

These concepts must not be collapsed into one "location" flag. A coordinate can be valid while its address is unresolved; an address can be recognizable while the point is outside operational coverage; a point can be in a service zone while no suitable hub, partner, directed corridor or tariff is available.

The current parcel booking assessment combines service-zone and administrative-boundary checks in a parcel-specific workflow. The lower-level administrative resolver is already reusable in principle, but the end-to-end assessment is not a generic location resolver. The ride flow and other location consumers must be audited before claiming behavioral parity.

## 2. Architectural decision

Build a **Shared Geographic Resolution Engine (SGRE)** as an internal backend capability.

Its single responsibility is:

> Given an untrusted location input, normalize it and resolve the coordinate to a uniquely verified canonical administrative identity, returning explicit provenance and uncertainty.

SGRE does **not** decide:
- whether a service is active or available;
- which ServiceZone should serve a request;
- whether a hub is eligible or closest in an operational sense;
- whether a partner is contracted, verified or capable;
- whether a directed route/corridor is available;
- what a booking or package costs;
- whether capacity, dispatch, payment or fulfilment is authorized.

Those remain decisions of their existing domain modules.

### 2.1 Modular-monolith invocation

SGRE is an internal application/service boundary first, not an internal HTTP API. Backend modules should call the shared service directly through dependency injection or an explicitly composed service. A module must not make an HTTP request back into the same Express application to reuse internal logic.

Existing public APIs remain workflow-oriented:
- Maps endpoints support address discovery and geocoding.
- Customer address endpoints save and retrieve customer-owned address records.
- Serviceability/quote/booking endpoints return workflow-specific decisions.
- Hub and partner discovery endpoints return eligible results for their own domains.

Add a public resolution endpoint only if the frontend has a demonstrated need for an independently callable, read-only assessment. Do not expose raw internal resolver operations merely because the service exists.

## 3. Four distinct data concepts

Do not use one type or database table to represent all location state.

### 3.1 LocationInput — untrusted request

A client may provide one of the supported input forms:

- `COORDINATES`: latitude and longitude supplied by a map pin or manual entry.
- `PLACE_REFERENCE`: a provider place ID, optionally accompanied by a selected display label.
- `ADDRESS_TEXT`: free-form address text requiring geocoding.
- `SAVED_ADDRESS_REFERENCE`: an owned saved-address ID to be loaded server-side.
- `DEVICE_LOCATION`: device-captured coordinates, with client-reported accuracy and capture time treated as hints, not proof.

A request must identify its input kind. Do not accept conflicting coordinates, place IDs and free text as equally authoritative fields without an explicit precedence rule. For saved-address references, the server must enforce ownership and load the stored values; never trust a client-supplied copy of the saved record.

Illustrative shape:

```ts
type LocationInput =
  | { kind: "COORDINATES"; latitude: number; longitude: number; source: "MAP_PIN" | "DEVICE_GPS" | "MANUAL" }
  | { kind: "PLACE_REFERENCE"; placeId: string; sessionToken?: string }
  | { kind: "ADDRESS_TEXT"; address: string }
  | { kind: "SAVED_ADDRESS_REFERENCE"; addressId: string };
```

The exact validator schema will be aligned with existing Express/Zod conventions during implementation.

### 3.2 ResolvedPoint — authoritative resolution result

A ResolvedPoint is a resolution result, not automatically a persistent customer record and not a serviceability decision.

Illustrative v1 contract:

```ts
type ResolvedPoint = {
  resolutionId: string;
  coordinates: {
    latitude: number;
    longitude: number;
    crs: "EPSG:4326";
  };
  address: {
    formattedAddress: string | null;
    placeId: string | null;
    status: "RESOLVED" | "UNAVAILABLE";
    provider: string | null;
  };
  administrative: {
    countryCode: string;
    stateId: string;
    lgaId: string;
    status: "VERIFIED";
  };
  provenance: {
    inputKind: LocationInput["kind"];
    inputSource: string;
    boundaryDatasetId: string;
    boundaryDatasetVersion: string;
    canonicalSnapshotKey: string;
    mappingVersion: string;
    resolutionMethod: string;
  };
  resolvedAt: string;
};
```

Contract rules:
- Coordinates are always WGS84 / EPSG:4326 at the application boundary.
- Latitude and longitude must be finite and in their legal numeric ranges.
- Country identity is not hardcoded into the contract. The first resolver implementation is Nigeria-only; unsupported countries return an explicit result.
- `formattedAddress` and `placeId` are nullable. A GPS coordinate may resolve to a verified State/LGA even when reverse geocoding is unavailable.
- Administrative identity must be uniquely resolved against an approved, verified canonical dataset and approved mappings. Names from Google, client assertions or ServiceZone labels are not canonical identity authority.
- Dataset and mapping provenance must identify the exact evidence used. A bare "verified" boolean is insufficient.
- The resolution ID is an assessment/correlation identifier, not a durable customer-location ID.
- Do not attach serviceZoneId, hubId, partnerId, routeId, tariffId or price to this object.

The exact mapping-version representation must be based on the existing schema. If there is no independent mapping version, use the canonical snapshot key plus the dataset/mapping evidence digest already persisted; do not invent a version field that cannot be supported.

### 3.3 LocationReference — reusable customer-owned location

The customer should capture a location once and reuse it across workflows. The existing `SavedCustomerAddress` model is the first persistence candidate and should be reused unless the schema audit proves it cannot support the required ownership/lifecycle.

A LocationReference is a stable reference to a customer-owned saved address, not a promise that its old operational decisions remain valid.

- The frontend stores/selects the saved-address ID and receives the latest address data from the backend.
- It must not repeatedly ask the user to type coordinates.
- A saved address can be reused as pickup or destination only after the user explicitly assigns it to that role.
- Editing the saved address or its coordinates creates a new resolution state.
- A saved address is not a shared/public location directory.
- Do not persist Google-derived content beyond what current Google Maps Platform terms permit. Retaining a Place ID is preferable to copying provider data into a proprietary address index.

### 3.4 OperationalAssessment — workflow-specific decision

Each operational consumer assesses the resolved point(s) against its own current data. An assessment must be distinct from ResolvedPoint and should include, where appropriate:

- decision status and stable reason code;
- resolution ID(s) and coordinate/point references;
- requested service type and workflow context;
- the specific evidence used (zone, availability window, hub capability, partner agreement, route, rate-card/tariff version);
- assessedAt and, where useful, expiresAt;
- an immutable snapshot when attached to a quote or accepted booking.

An assessment is not valid forever. Reuse the resolved location; re-evaluate the operational decision when its source data or workflow context changes.

## 4. Resolution algorithm

### Stage 0 — load and authorize input

1. Validate the discriminated input shape.
2. If the input references a saved address, load it from the database and enforce customer ownership.
3. Record the source kind for provenance.
4. Never infer that the device's current location is the destination. Device location may be offered as a pickup/current-location candidate, but the user must explicitly choose the workflow role.

### Stage 1 — normalize coordinates

1. Resolve a Place ID or address string through the configured server-side Maps provider when applicable.
2. For raw coordinates, validate numeric range and normalize to the backend's canonical numeric representation.
3. Ensure all geometry operations use longitude/latitude order internally where required by GeoJSON, while public contracts remain explicitly named latitude/longitude.
4. Reject non-finite, out-of-range or malformed values.
5. Apply the currently supported-country policy. A successful provider lookup alone does not establish operational support.

### Stage 2 — resolve address metadata independently

- Place details/geocoding may provide a formatted address and provider reference.
- Coordinate-only input may use reverse geocoding if/when a server-side provider method is implemented.
- Address lookup failure must not erase a valid coordinate or automatically invalidate a verified administrative resolution.
- Return address status separately from administrative status.
- Never expose the Google API key to the browser.

**Known gap:** the current Maps module has autocomplete, place details, forward geocoding and route computation; no reverse-geocoding endpoint/provider method was found in the audited source. "Use my location" cannot promise a human-readable address until this is implemented or an alternative user-confirmation flow is designed.

### Stage 3 — resolve canonical administrative identity

1. Load the currently approved/verified administrative boundary snapshot.
2. Verify dataset status, verification evidence/digest and expected canonical snapshot key.
3. Verify that every required source feature has exactly one approved mapping to a canonical State/LGA.
4. Validate geometry and hierarchy before point resolution.
5. Resolve the point against the prepared canonical boundary set.
6. Require one unambiguous State and LGA result.
7. Fail closed when the dataset, mappings, hierarchy or geometry is invalid, missing, stale under the governing policy or ambiguous.

The existing `prepareNigeriaAdministrativeBoundaries` and `resolveNigeriaAdministrativePoint` functions are the first implementation candidates. Reuse them behind SGRE; do not fork or copy their geometry/mapping logic.

### Stage 4 — return resolution result

Return a ResolvedPoint only when canonical administrative resolution succeeds. Address metadata may be unresolved and nullable. If coordinate normalization succeeds but administrative resolution does not, return a typed failure result rather than a partially authoritative ResolvedPoint.

### Stage 5 — hand off to a domain decision

The caller supplies the requested service/workflow context to the relevant domain service. SGRE must not silently call every downstream module or return a composite "everything is available" boolean.

## 5. Resolution outcomes and errors

The internal result should be discriminated and machine-readable. Proposed outcomes:

| Outcome | Meaning | Caller behavior |
|---|---|---|
| `RESOLVED` | Coordinate maps to exactly one verified canonical State/LGA | Continue to the requested domain assessment |
| `INVALID_INPUT` | Malformed input, invalid coordinate range or conflicting input | Return validation error; request correction |
| `COUNTRY_UNSUPPORTED` | Point is outside currently supported resolution geography | Explain unsupported geography; do not imply coverage |
| `ADMIN_BOUNDARY_UNAVAILABLE` | No usable verified snapshot is available | Fail closed; operational location assessment unavailable |
| `ADMIN_MAPPING_UNVERIFIED` | Required source-to-canonical mappings are incomplete/unapproved | Fail closed; require data governance action |
| `ADMIN_GEOMETRY_INVALID` | Required boundary geometry/hierarchy cannot be trusted | Fail closed; require data correction |
| `ADMIN_LOCATION_AMBIGUOUS` | Point matches multiple incompatible canonical administrative areas | Fail closed; never pick arbitrarily |
| `ADMIN_LOCATION_NOT_FOUND` | Point is not contained by exactly one State and one LGA in the verified snapshot | Fail closed; do not infer country support or operational coverage |
| `ADDRESS_UNRESOLVED` | Optional human-readable address lookup failed | Preserve valid coordinate/admin resolution; request manual label only if workflow requires it |

Use existing HTTP error envelope and stable application error codes. Do not conflate provider outage with out-of-service-area. A provider outage that prevents address discovery is not evidence that the point is outside service coverage.

## 6. Domain module dependency map

| Consumer | Input | Own decision (not SGRE's job) |
|---|---|---|
| Customer addresses | LocationInput / ResolvedPoint | Ownership, validation, preferred pickup and saved-address lifecycle |
| Parcel serviceability | Resolved pickup + destination | Active parcel zones and service availability |
| Ride serviceability | Resolved pickup + destination | Ride-specific zones, availability and ride rules |
| Hub discovery | ResolvedPoint + requested capability | Hub status, public capability, service scope, distance ranking and eligibility |
| Partner discovery | ResolvedPoint(s) + service/route context | Partner verification, agreement, capability and current operational eligibility |
| Route assessment | Resolved origin + destination | Directed corridor/path availability and route mode |
| Pricing | Route/zone assessment + package/ride facts | Select the correct tariff engine and assess versioned prices |
| Booking | Resolved points + fresh assessments | Acceptance, quote/booking snapshot and transactional invariants |
| Dispatch | Accepted booking snapshot + current operational state | Executor eligibility, capacity, assignment and fulfilment readiness |

Dependency direction:

```text
LocationInput
    |
    v
Shared Geographic Resolution Engine
    |
    +----> ResolvedPoint (origin / destination / candidate)
                 |
                 +----> Customer Address
                 +----> Parcel Serviceability ----> Parcel Route ----> Parcel Pricing
                 +----> Ride Serviceability ------> Ride Pricing
                 +----> Hub Discovery
                 +----> Partner Eligibility / Partner Discovery
                 |
                 +----> Booking assessment and immutable booking snapshot
                                  |
                                  v
                            Dispatch / Fulfilment
```

This is a conceptual dependency map, not a mandate to make all consumers call each other. Each domain owns its decision and data access.

### 6.1 Important domain separations

- Canonical State/LGA is administrative identity, not serviceability.
- ServiceZone is an operational coverage object, not a canonical administrative boundary.
- HubPoint is a physical/operational point, not a ServiceZone.
- TransportPartner and PartnerAgreement are commercial/operational entities, not hubs.
- Platform route tariffs, partner transport rates, partner hub-service rates and ride pricing remain separate pricing authorities.
- Haversine distance can rank nearby hubs or partners; it cannot prove that they can serve a route or booking.
- A straight-line distance is not a route, corridor or pricing authority.

## 7. Reuse, caching and freshness

The system should minimize repeated user entry without reusing stale operational decisions.

| Information | Reuse policy |
|---|---|
| Saved address reference | Reuse until edited/deleted or ownership changes |
| Coordinates | Reuse with the selected address; re-resolve after coordinate/address edits |
| Canonical administrative resolution | Reuse only with its dataset/mapping provenance; re-resolve when governing geography changes |
| Address display metadata | Reuse subject to provider terms and refresh policy |
| Serviceability | Reassess when service type, zones, availability or point changes |
| Hub/partner eligibility | Reassess when capability, status, agreement or request context changes |
| Route and pricing | Reassess when endpoints, route topology, package/ride facts, tariff or rate-card versions change |
| Booking/quote assessment | Persist immutable evidence snapshot; revalidate required live gates at acceptance/execution |

Do not create a long-lived cache that treats an old "serviceable" result as proof of current coverage. If caching is introduced, key it by exact coordinate/precision, canonical dataset/mapping provenance and the relevant domain evidence/version; define invalidation before enabling it.

## 8. Frontend consumption contract

The frontend should build a reusable location-selection experience around a **selected location reference**, not around repeated raw coordinate fields.

### 8.1 User flow

1. User chooses a source: saved address, search, map pin, or device location.
2. Frontend obtains a candidate input.
3. Backend resolves the candidate and returns a normalized point/result.
4. UI shows the human-readable address when available and a verified administrative label where appropriate.
5. User confirms the selected point and explicitly assigns it to pickup, destination, or another named role.
6. Frontend retains the returned resolution/selection reference for the current workflow.
7. When a later module needs that location, the UI reuses the saved-address reference or current workflow selection; it does not ask the user to retype coordinates.
8. The consuming endpoint performs a fresh domain-specific assessment and returns its own result.
9. If the user changes the point, all dependent quote/serviceability/hub/partner/pricing selections are invalidated and reassessed.

### 8.2 Frontend rules

- Never treat browser GPS as a destination by default.
- Never expose or store the Google server API key in frontend code.
- Do not derive State/LGA IDs by matching Google component names or free-text address strings.
- Do not assume that a resolved address is serviceable.
- Do not show a price until the pricing endpoint returns a valid assessment.
- Do not imply that the nearest hub or partner is eligible solely because it is nearby.
- Preserve the difference between address-resolution errors and serviceability errors.
- Keep latitude/longitude in the application state/API payload where required, but do not make manual coordinate entry the normal customer UX.
- Saved-address reuse must be explicit and user-visible; do not silently substitute the user's current GPS for a previously selected pickup or destination.
- A location selection is not a booking, quote, capacity reservation or dispatch authorization.

### 8.3 Suggested frontend component boundaries

These are UX components, not backend domain authorities:

- `LocationPicker`: orchestrates saved address, search, map pin and device location sources.
- `AddressSearch`: Maps autocomplete and selected-place confirmation.
- `CurrentLocationAction`: permission-aware device coordinate capture; must communicate when reverse-geocoded label is unavailable.
- `LocationConfirmation`: displays formatted address, State/LGA and edit/confirm actions.
- `SavedAddressSelector`: retrieves customer-owned address references.
- `LocationRoleField`: explicitly assigns the selected point to pickup, destination, home, work or another domain-specific role.
- `ServiceabilityResult`: displays a domain response; it is not part of the generic picker.
- `NearbyHubResults` / `PartnerResults`: separate discovery results with their own eligibility and distance context.

The shared picker should not own parcel pricing, ride pricing, hub ranking or partner selection.

## 9. Existing implementation to reuse and gaps to close

Source audit on backend `main` confirms:

- Canonical geography models and administrative boundary dataset/feature/mapping models exist.
- `prepareNigeriaAdministrativeBoundaries` and `resolveNigeriaAdministrativePoint` already implement verified administrative point resolution.
- Parcel booking location assessment currently combines active parcel service-zone resolution with canonical State/LGA resolution and zone-to-administration consistency checks.
- `resolveParcelServiceZonesByCoordinates` resolves active parcel zones but does not itself perform the full canonical administrative assessment.
- Service-zone resolution has explicit polygon validation, ambiguity handling and LGA-specific-over-state-wide precedence.
- Maps currently supports autocomplete, place details, forward geocoding and route computation; reverse geocoding was not found.
- Public geography routes list canonical States and LGAs; no general coordinate-to-administrative resolver endpoint was found.
- Hub discovery proximity and partner rate assessment exist as domain capabilities, but proximity is not eligibility and rate assessment is not generic location resolution.
- Ride booking currently accepts client-supplied pickup/destination ServiceZone IDs alongside coordinates and address strings. Its service validates that those IDs refer to active zones with `PASSENGER_RIDE` availability, then prices from the pickup zone; it does not resolve the supplied coordinates to canonical State/LGA or independently derive the ride ServiceZone IDs. This is a confirmed contract gap, not merely an unverified possibility. Ride integration must derive zones server-side from the coordinates through a ride-specific serviceability assessment; client zone IDs should be removed or treated only as non-authoritative hints during a separately versioned compatibility transition. Do not copy parcel serviceability semantics blindly.
- Existing saved customer addresses are the preferred first persistence candidate; do not add a second customer location table without a proven gap.

This is a source audit, not a runtime/deployed API verification. Deployed Render commit parity and end-to-end frontend behavior remain unverified.

## 10. Implementation sequence and gates

### GEO-09A — Contract and source audit (this document)
- Document trust boundaries, data concepts, algorithm, errors, module map and frontend contract.
- Confirm existing schema/resolver reuse.
- No runtime or database changes.

**Exit gate:** architecture reviewed; exact resolver repository dependencies and caller integration points identified.

### GEO-09B — Internal resolution service (implemented in source; verification pending)
- Added `src/modules/geography/geographic-intelligence.service.js` as an internal application service.
- Added `src/modules/geography/geographic-intelligence.repository.js` as the shared Prisma snapshot reader.
- Refactored the parcel repository to delegate verified administrative snapshot loading to the shared repository, avoiding a second copy of the database query.
- Reused `prepareNigeriaAdministrativeBoundaries` and `resolveNigeriaAdministrativePoint` without copying polygon or mapping logic.
- The service accepts validated WGS84 coordinates and a controlled input-source label, then returns either a `RESOLVED` point with dataset/mapping provenance or a structured `UNRESOLVED` outcome.
- The v1 service is coordinate-based. Saved-address ownership lookup and Places/address resolution remain adapter responsibilities and are not implemented here.
- Address metadata is intentionally absent from the result until Maps enrichment is separately implemented. A readable address is not required for verified administrative identity.
- Added unit tests for verified resolution, invalid coordinates, invalid source, missing snapshot, incomplete mappings, overlap ambiguity and out-of-snapshot points.
- No database migration, public route, service-zone decision, hub/partner lookup or pricing behavior was added.

**Verification status:** GitHub source changes and tests are committed; the test suite has not been executed in a local Node 22 runtime. Do not treat source-added tests as passing until executed.

**Exit gate:** run the focused geographic resolver and existing parcel location-assessment tests, then the full backend suite. Confirm the parcel repository refactor is behavior-preserving.

### GEO-09C — Consumer integration audit and adapter

#### GEO-09C1 — Parcel shared-resolver integration (implemented in source; verification pending)
- Added `resolveCoordinatesBatch` to the shared geographic-intelligence service. It validates all named endpoints before reading geography, loads or accepts one verified snapshot, prepares it once per batch, and resolves each endpoint against that same evidence set.
- Kept `resolveCoordinates` as a single-point compatibility wrapper over the batch contract.
- Parcel booking assessment now resolves pickup and destination administrative identity through the shared engine using the same snapshot it uses for parcel-specific canonical-LGA containment checks.
- Parcel-specific active-zone resolution, optional zone-hint mismatch checks, State/LGA consistency, full-polygon LGA containment and sender State/LGA assertions remain owned by the parcel assessment.
- No parcel availability, quote, tariff or booking behavior was intentionally changed.
- Added batch tests for one-snapshot reuse, independent endpoint IDs, duplicate keys and invalid coordinates. Tests have not been executed locally.

**Verification status:** source changes are committed to the GEO-09 branch. Node 22 focused tests, existing parcel assessment tests and the full backend suite remain unexecuted because the local PC is unavailable.

#### GEO-09C2 — Ride coordinate-derived serviceability (implemented in source; verification pending)
- Added a ride-specific location assessment that resolves pickup and destination coordinates through SGRE, then resolves active zones using only `PASSENGER_RIDE` availability.
- Ride zones are resolved from server-side point-in-polygon checks with the existing same-State LGA-specific-over-state-wide precedence and fail-closed ambiguity behavior.
- The ride assessment checks zone State/LGA identity against the SGRE result and validates LGA-specific zone containment against the canonical LGA polygon.
- Ride pricing still uses the existing `PASSENGER_RIDE` `PricingRule`; its pickup zone is now the server-resolved zone.
- Removed the requirement for client zone IDs. Legacy IDs remain optional compatibility hints and cause a conflict if they disagree with coordinate resolution; they never determine the persisted zone or pricing selector.
- Ride booking event metadata now records the administrative dataset/version, canonical snapshot key, resolved State/LGA and server-derived zone IDs.
- The ride repository delegates verified administrative snapshot loading to the shared geography repository rather than duplicating the Prisma query.
- Added ride assessment and coordinate-only schema tests. Tests have not been executed locally.

**Verification status:** source integration and regression tests are committed. Node 22 focused tests, existing ride tests (if any), and the full backend suite remain unexecuted because the local PC is unavailable.

#### GEO-09C3 — Partner and hub consumer audit (source audit complete; integration pending)
- Customer partner price comparison currently resolves parcel ServiceZones directly through `resolveParcelServiceZonesByCoordinates`, then calls the directed route planner and shared end-to-end partner-rate assessor. This preserves parcel availability and partner tariff rules, but bypasses SGRE canonical State/LGA resolution and the parcel zone-to-administration consistency checks. The correct integration is to reuse the parcel location assessment before route and partner-rate assessment; do not make the partner-rate assessor resolve geography itself.
- Customer hub discovery currently supports radius-based Haversine ranking of active, publicly discoverable parcel hubs. The nearby query checks public-service eligibility, active partner status and active parcel availability, but it does not resolve the search coordinate to a canonical State/LGA or prove that a returned hub's service zone contains that point. Therefore, its result means **nearby discoverable hubs**, not **hubs eligible to serve this address**.
- Hub discovery also accepts optional State/LGA/service-zone filters. These are directory filters, not proof that the coordinate is inside that operational zone. Do not silently reinterpret them as serviceability.
- Keep the two hub use cases distinct: proximity discovery may rank nearby hubs; address-specific serviceable-hub discovery must first resolve the point and then apply explicit hub public-service/capability and service-zone eligibility rules.
- Booking and ride request payloads do not identify whether coordinates originated from GPS, saved addresses, Places or map pins. The consumer adapters therefore record `BOOKING_REQUEST` provenance rather than falsely labelling every coordinate as manual entry. More precise provenance must come from a trusted upstream selection flow, not a client assertion.
- **Transactional freshness remains an explicit release gate:** parcel and ride assessments currently read active zones, boundary evidence and pricing before their separate booking-creation transaction. The new resolver does not close this pre-existing time-of-check/time-of-use window. Before treating either flow as fully hardened, revalidate the selected zone's current service availability and applicable pricing inside the booking transaction (or persist an immutable assessment under an equivalent serializable transaction).

**Next integration work**
- Route partner price comparison through the parcel location assessment so it receives canonical administrative validation and the same parcel zone checks as booking.
- Define an explicit address-specific hub discovery contract; preserve the existing nearby directory semantics and label them accurately.
- Identify any remaining consumers that accept coordinates or zone IDs without canonical identity and domain-specific validation. resolve pickup/destination zones server-side from coordinates using `PASSENGER_RIDE` availability; client zone IDs must not determine ride serviceability or pricing.
- Define a ride-specific serviceability adapter; do not reuse parcel availability or tariff rules.
- Compare partner quote/discovery callers and hub discovery to identify which should resolve coordinates through SGRE and which already receive trusted internal points.
- Preserve each domain's existing availability, route and pricing checks.
- Correct the ride trust boundary: resolve pickup/destination zones server-side from coordinates using `PASSENGER_RIDE` availability; client-supplied zone IDs must not determine ride serviceability or pricing.
- Define a ride-specific serviceability adapter; do not reuse parcel availability or tariff rules.
- Compare partner quote/discovery callers and hub discovery to identify which should resolve coordinates through SGRE and which already receive trusted internal points.
- Preserve each domain's existing availability, route and pricing checks.

**Exit gate:** parcel and ride location identity are consistent; their serviceability decisions remain distinct. Runtime acceptance requires focused Node 22 tests and the full backend suite.

### GEO-09D — Address and Maps enrichment
- Add server-side reverse geocoding only after provider policy, country scope, result schema and failure semantics are specified.
- Reuse saved customer addresses; do not introduce duplicate persistence.
- Add frontend-facing address selection/assessment contract only where the current APIs cannot support the flow.

**Exit gate:** saved address, Places search and device location can produce a confirmed selected point without exposing provider credentials.

### GEO-09E — Hub, partner, route and pricing consumers
- Add explicit resolved-point adapters to each domain.
- Keep hub distance ranking separate from operational eligibility.
- Keep partner agreement/capability checks separate from geographic resolution.
- Keep directed route and tariff engines separate.
- Record evidence/version snapshots where quote or booking lifecycles require them.

**Exit gate:** every consumer has an explicit input contract and does not infer serviceability from location resolution.

### GEO-09F — Frontend rollout and acceptance
- Build shared location selection and role assignment components.
- Integrate customer addresses, parcel pickup/drop-off and ride pickup/destination.
- Add hub/partner discovery only against their verified backend contracts.
- Test permission denial, GPS unavailable, address lookup outage, ambiguous boundaries, unsupported geography, out-of-zone points, stale quotes and edited saved addresses.
- Verify responsive/mobile, keyboard and screen-reader behavior.

**Exit gate:** user enters/selects a location once per intended role; all downstream decisions remain fresh and server-authoritative.

## 11. Non-goals and prohibited shortcuts

- No generic `isLocationValid` or `isCovered` boolean spanning all domains.
- No State/LGA lookup based solely on Google address component labels.
- No direct use of ServiceZone labels as canonical administrative identity.
- No merging of ServiceZone, HubPoint, TransportPartner or PricingRule into a single geographic entity.
- No single tariff table for parcel, ride, partner transport and hub services.
- No silent fallback from one pricing engine to another.
- No arbitrary selection when multiple boundaries/zones match.
- No client-side coverage decision treated as authoritative.
- No schema migration until a specific persistence requirement is proven.
- No production data changes or operational activation in GEO-09A/B.
- No claim of international operational support based only on the presence of a Country model.

## 12. Acceptance criteria for the architecture

- [ ] One documented ResolvedPoint contract with independent address and administrative status.
- [ ] LocationInput is discriminated and treated as untrusted.
- [ ] SavedCustomerAddress is evaluated for reuse before adding persistence.
- [ ] SGRE is independent of ServiceZone, hub, partner, route and pricing decisions.
- [ ] Administrative resolution is tied to approved dataset/mapping provenance.
- [ ] Address lookup failure is not misreported as serviceability failure.
- [ ] All consuming modules and their separate responsibilities are mapped.
- [ ] Frontend can reuse a selected/saved point without re-entering coordinates.
- [ ] Pickup/destination role assignment is explicit.
- [ ] Operational decisions are refreshed independently of location reuse.
- [ ] No backend behavior, schema or production data is changed by this documentation slice.

---

**Next implementation slice:** integrate partner price comparison with the parcel location assessment, then design address-specific hub discovery separately from proximity-only hub search. Run focused Node 22 resolver, parcel, ride and partner tests before the full backend suite.
