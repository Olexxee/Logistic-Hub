# GEO-14 — Canonical administrative identity without mandatory boundary inference

**Status:** GEO-14A source audit complete. GEO-14B, GEO-14C, GEO-14D and GEO-14E backend implementations merged and deployed. GEO-14E customer frontend integration is also merged and deployed. The customer-facing Ride frontend remains deferred.
**Scope:** Customer parcel and Passenger Ride booking identity, saved addresses, Integration Quote revalidation, partner price comparison and dispatch. The customer-facing Ride frontend remains deferred.
**Decision:** Canonical State/LGA identity is validated against the administrative directory. Boundary polygons are optional spatial evidence and inference inputs, not a mandatory booking prerequisite.

## Why this change exists

The existing customer booking flow already collects a State and LGA for pickup and destination, but the backend then independently resolves the supplied coordinates through the verified administrative polygon snapshot and compares the results with the selected identifiers. This made a boundary dataset a hard dependency even when the customer had explicitly selected canonical administrative records.

That coupling is unnecessary for basic administrative identity. It also causes quote creation to repeat coordinate-to-LGA inference after a booking has already persisted its endpoint State/LGA IDs.

The intended separation is:

1. **Administrative identity:** canonical country, State and LGA directory; active LGA-to-State relationship.
2. **Physical location:** formatted address and WGS84 coordinates used for pickup, delivery, proximity and navigation.
3. **Service-region configuration:** active State region and exact LGA membership.
4. **Service capability:** effective Parcel Delivery availability for each endpoint LGA.
5. **Driver operations:** driver service availability, LGA coverage, vehicle eligibility, verification and fresh GPS.
6. **Route and pricing:** directed corridor, route availability, platform tariff and partner rates.
7. **Dispatch:** consumes the above authorities and rechecks current eligibility; it does not create them.

A polygon is useful evidence for coordinate-based inference, spatial analysis and proximity features. It is not required when a customer explicitly selects a valid canonical State/LGA pair.

## GEO-14A — source audit findings

- The frontend already submits pickup and destination State/LGA IDs alongside address coordinates.
- The backend booking assessment required a verified or provisionally scoped boundary snapshot even when both pairs were supplied.
- Quote creation re-resolved the persisted coordinates to administrative identity and service zones, so a later boundary-resolution failure could invalidate a booking's quote.
- Saved addresses allowed a State/LGA pair to be stored without verifying that the LGA belonged to that State.
- Dispatch rechecked active zones and driver coverage but did not visibly recheck effective Parcel Delivery availability for both exact endpoint LGAs.
- Driver GPS is telemetry and does not need administrative polygon resolution.
- Driver LGA coverage is a separate operational preference and must not substitute for LGA service activation.

## GEO-14B — implementation contract

### Customer-confirmed identity

When both pickup and destination State/LGA pairs are supplied:

- Require both IDs for both endpoints. Partial administrative assertions are rejected.
- Resolve each LGA by its ID and parent State ID against the active Nigerian administrative directory.
- Reject missing, inactive or cross-State LGA references.
- Resolve the service zone using exact LGA membership and effective Parcel Delivery availability.
- Persist the canonical State/LGA IDs and record the resolution method as `CUSTOMER_CONFIRMED`.
- Do not load or evaluate administrative boundary polygons for this path.
- Continue requiring valid pickup and destination coordinates because physical fulfilment still requires them.

When neither endpoint pair is supplied, a compatibility path retains the existing coordinate-based spatial inference. Supplying only one pair or a partial pair is not treated as a request for fallback inference.

### Quote revalidation

For bookings with all four persisted State/LGA IDs:

- Revalidate that both LGAs still belong to their active canonical States.
- Re-resolve active service zones from exact LGA membership.
- Recheck effective Parcel Delivery availability for both endpoints.
- Verify the resolved zones still match the booking's persisted zone IDs.
- Do not re-run polygon-based administrative identity inference.

Legacy bookings without complete canonical endpoint IDs retain the old coordinate-inference path until separately migrated or retired. No historical record backfill is included in this implementation slice.

### Saved-address integrity

- Validate State/LGA parent-child identity on address creation.
- Validate the merged State/LGA pair when either administrative identifier changes.
- Do not block unrelated edits to legacy addresses that already contain an invalid pair.
- Do not silently repair or backfill old address records.

### Dispatch freshness

At both driver-offer creation and fare acceptance/assignment reservation:

- Require canonical endpoint LGA IDs.
- Recheck that each endpoint LGA remains a member of its assigned active zone.
- Recheck effective Parcel Delivery availability for each exact LGA.
- Keep driver LGA coverage separate from service activation.

## Deliberate trust boundary and limitations

Customer-confirmed administrative identity is an explicit customer assertion validated against the canonical directory. It is not a claim that a polygon independently proved the supplied coordinate lies inside that LGA.

Coordinates remain mandatory physical-location data, but the customer-confirmed path deliberately does not infer or override State/LGA identity from them. Google Places administrative labels remain hints, not canonical IDs. If later product requirements demand independent proof that a coordinate lies within a selected LGA, that must be introduced as a separate corroboration or review control—not silently reintroduced as a mandatory polygon dependency.

GRID3 remains operational reference material, not legal or cadastral certification. This change does not approve its pending crosswalk mappings, attest its dataset or activate every Nigerian State/LGA.

## Implementation and verification record

Backend implementation branch: `feat/geo-14b-canonical-location-integrity`.
Backend PR [#468](https://github.com/Olexxee/Logistic-Hub/pull/468) merged as `16aed404136cd8d05f9586e3b4b627f08429a120`.
Frontend alignment PR [#188](https://github.com/Olexxee/logistic-frontend/pull/188) merged as `79c566cc6dc2cfec26c985f3ca6cce8849cb6dbf`.
Backend Render deployment `dep-dclt4c5bedkc73akcg10` reported `live`; frontend Vercel deployment `dpl_EzUaWS95FYqWpQKEn1YhgTih1AM4` reported `READY`.

Implemented in the current PR branch:

- Saved-address State/LGA ownership validation and regression tests.
- Exact endpoint LGA Parcel Delivery rechecks in dispatch offer creation and assignment reservation.
- Customer-confirmed canonical State/LGA booking assessment without boundary snapshot reads.
- Exact LGA service availability loaded into the shared parcel-location assessment repository.
- Quote revalidation through persisted canonical identities and fresh serviceability checks.
- Legacy spatial inference retained only when neither endpoint supplies administrative IDs.
- Frontend source comments and location error messages aligned with the new contract.

Final backend CI: 1,615 passed, 22 skipped, 0 failed; Prisma validation/client generation, migration checks and application topology passed. Frontend build passed.

No schema changes, migrations, production SQL writes, data backfills, booking modifications or saved-address modifications were part of this implementation. The code was deployed; no synthetic production booking or authenticated end-to-end booking test was performed. Merge and deployment status must be recorded only after final checks and release verification.

## GEO-14C — Passenger Ride canonical identity (merged and deployed)

The Passenger Ride backend consumer now uses the same customer-confirmed identity contract.

- `POST /ride-bookings` accepts pickup and destination State/LGA identifiers.
- If any administrative identifier is supplied, all four identifiers are required. Partial assertions are rejected rather than silently switching to polygon inference.
- Each LGA is validated against its selected active Nigerian State through the canonical directory.
- Exact-LGA `PASSENGER_RIDE` availability and active service-zone membership are resolved independently of boundary polygons.
- Coordinates remain mandatory for physical pickup and destination positioning.
- Coordinate-only requests retain the existing verified spatial-inference compatibility path; this is not the preferred new-client contract.
- Booking event metadata records the resolution method and confidence. Customer-confirmed resolution has no polygon dataset provenance and must not be represented as spatially verified.
- Driver matching and passenger fare acceptance recheck current exact-LGA Passenger Ride availability and confirm the resolved service-zone IDs still match the persisted ride snapshot, within serializable transactions. Driver LGA coverage remains a separate capacity condition and cannot substitute for service activation.
- The existing nullable State/LGA foreign-key columns on `ride_bookings` are reused; this slice requires no schema migration or historical backfill.
- OpenAPI request documentation and regression tests are merged in backend PR [#470](https://github.com/Olexxee/Logistic-Hub/pull/470).
- Render deployment `dep-dclteu8u01pc73eghaag` reported `live` on merge commit `c69ec58f0bfd083ac63539573491621ac180716e`; runtime logs confirmed the app started and connected to Prisma Postgres.

**Implementation boundary:** this is a backend API migration only. The operational frontend's Rides page remains a placeholder; a customer-facing Ride booking UI and authenticated end-to-end acceptance have not been delivered or verified. No synthetic production booking was created.

## GEO-14D — Integration Quote canonical service-zone resolution (merged and deployed)

Phase 2E already accepted canonical endpoint IDs and priced canonical corridors, but its default service-zone resolver still used coordinate-based administrative inference. That left canonical integration quote sessions dependent on a verified boundary snapshot.

The GEO-14D correction:
- Uses `resolveParcelServiceZonesByAdministrativeIdentity` when all four canonical endpoint IDs are present.
- Applies this resolver during both quote creation and option acceptance, using the persisted session IDs during acceptance.
- Validates active Nigerian State/LGA parentage, exact LGA Parcel Delivery service-zone membership, effective service availability and optional ServiceZone hints.
- Does not load administrative boundary snapshots in canonical-ID mode.
- Retains the coordinate-based resolver only when all four canonical IDs are omitted.
- Adds regression coverage proving canonical quote creation and acceptance succeed when the administrative boundary dataset is unavailable, while legacy coordinate-only requests remain fail-closed.

Backend PR [#472](https://github.com/Olexxee/Logistic-Hub/pull/472) merged as `860916d3fdcb1b3436b6569d20afb50218b3117e`. Render deployment `dep-dcltlojl550s73d1amug` reported `live` on that commit. No schema migration or production data change was required.

See [Canonical Geography for Integration Quote Sessions — Phase 2E](canonical-integration-quote-geography-phase-2e.md) for the full integration contract and pricing behavior.

## GEO-14E — Partner price comparison canonical corridors (merged and deployed)

The customer-facing comparison page already collects pickup and destination State/LGA identifiers but previously dropped them from the request. The backend accepted coordinates only, and the comparison assessor used legacy ServiceZone-pair partner rates.

The GEO-14E implementation:
- Sends all four selected State/LGA IDs from the frontend with the required physical coordinates.
- Validates the identifiers as an all-or-none set and resolves exact active LGA Parcel Delivery serviceability without administrative boundary polygons.
- Passes customer-confirmed endpoint IDs to the partner rate assessor so new requests use directed `geographicCorridorId` rate cards.
- Preserves coordinate-only compatibility for legacy callers; those callers continue using legacy ServiceZone-pair rate cards.
- Renders canonical corridor endpoints in the public partner directory while retaining legacy ServiceZone-pair labels.
- Filters disabled or out-of-window canonical corridors from public directory coverage.

Backend PR [#474](https://github.com/Olexxee/Logistic-Hub/pull/474) merged as `11a7554102e8a9d0e5bb40392d26c3e3633ca221`; customer frontend PR [#189](https://github.com/Olexxee/logistic-frontend/pull/189) merged as `9736fa6b1a19558fa9841f60aefe71072d2e7250`. Render deployment `dep-dcltv6rncjis73bi7o4g` reported `live`; Vercel production deployment `dpl_CC8p8GNzuZ4k5xQhkXFo9ivCf4Sd` reported `READY`. Existing PartnerRate corridor support is reused; no schema migration or production data change was performed.

## Explicitly not completed

- Passenger Ride frontend booking UI remains a placeholder; the GEO-14C backend API is merged and deployed, but no authenticated end-to-end booking test has been performed.
- All address consumers have not been proven to use the new shared contract.
- Historical saved-address inconsistencies have not been inventoried or repaired.
- Legacy parcel bookings without canonical endpoint IDs still use spatial fallback during quote revalidation.
- Production behavior has not been authenticated or smoke-tested.
- Nationwide service availability, driver capacity, hub coverage and corridor pricing are not implied by the canonical administrative directory.
