# Pricing and Route Integrity Remediation

**Status:** In progress — first route-integrity implementation committed; automated execution pending  
**Working branch:** `fix/pricing-route-integrity`  
**Scope:** Customer shipment quotes and generic integration quotes  
**Change policy:** Preserve existing commercial rules and route modes unless a test demonstrates an unsafe behavior.

## Objectives

1. Make service-zone resolution authoritative inside Logistic Hub.
2. Apply one serviceability policy to customer and integration quote creation.
3. Revalidate route eligibility and the selected commercial terms when a quote is accepted.
4. Remove duplicated partner-rate assessment logic without changing the resulting prices.
5. Add regression coverage for the identified trust-boundary and stale-quote cases.

## Findings

### P1 — Integration-supplied service-zone IDs are trusted

The integration quote request currently requires `pickupServiceZoneId` and `destinationServiceZoneId`. The integration service passes these IDs to the route planner alongside coordinates. The route planner checks that the zones exist and are active, but this does not establish that the supplied coordinates lie within those zones.

**Required behavior:** resolve both endpoints from their coordinates using the server-owned service-zone boundaries. Reject unresolved or ambiguous coordinates. If compatibility requires accepting zone ID hints, treat them only as assertions and reject any mismatch with the server-resolved zone. Persist and price using only the resolved IDs.

### P1 — Serviceability checks differ by quote channel

Customer quote creation checks active endpoint zones, parent state/country status and effective parcel-delivery availability. The integration route-planning path does not consistently apply the same checks, particularly for contracted `END_TO_END` pricing.

**Required behavior:** introduce/reuse a shared serviceability assessment that checks both endpoint zones, active parent geography and effective parcel availability at the supplied assessment time. Apply it to customer and integration quote creation, and fail closed.

### P1 — Quote acceptance does not revalidate every route mode

Integration quote acceptance currently rebuilds and compares the commercial assessment for `HUB_ASSISTED` options only. Other route modes can be selected without equivalent fresh route and price assessment.

**Required behavior:** reconstruct the original request from the persisted quote session, re-run route resolution, serviceability and the applicable tariff/rate-card assessment for every selectable route mode, then compare the selected option's route snapshot, currency, rate snapshot and all customer-facing amounts. Reject stale or changed options and require a fresh quote.

### P2 — Partner-rate assessment duplication

Customer and integration quote paths contain overlapping partner-rate assessment logic.

**Required behavior:** extract a shared domain service only after mapping both callers' inputs/outputs and current commercial rules. Preserve currency handling, rate-card selection, package matching, ambiguity behavior, platform charges, and snapshots. Add parity tests before switching both callers.

### P2 — Route-planning distance semantics

Hub candidate selection uses Haversine straight-line distance. This is a candidate heuristic, not road distance or ETA.

**Required behavior:** retain explicit naming/documentation as straight-line distance. Do not present it as road distance or optimized travel time. Road-network optimization is out of scope for this remediation.

## Implementation sequence

- [x] Add server-owned coordinate-to-zone resolution to integration quote creation. Regression cases added; execution pending.
- [x] Add shared endpoint serviceability enforcement to customer and integration quote creation and customer quote acceptance. Regression cases added; execution pending.
- [x] Revalidate every integration quote route mode and its price at acceptance. Regression cases added for END_TO_END partner rate and serviceability changes; execution pending.
- [ ] Extract shared partner-rate assessment with behavior-preserving parity tests.
- [ ] Update integration request schema/API documentation to clarify that zone IDs are optional assertions or are removed from client authority.
- [ ] Reconcile existing pricing and integration documentation.
- [ ] Run focused tests, full test suite, lint and CI.

## Regression matrix

| Scenario | Expected result |
|---|---|
| Coordinates fall inside supplied zone IDs | Resolve and price using server-resolved zones |
| Coordinates fall inside different zones than supplied hints | Reject with a stable validation/conflict error |
| Coordinate falls outside all serviceable zones | Reject; no quote session or price is created |
| Coordinate matches overlapping zones | Reject as ambiguous; do not pick by ordering |
| Endpoint zone is inactive | Reject |
| Parent state/country is inactive | Reject |
| Parcel availability is disabled, not yet effective, or expired | Reject |
| Availability changes after quote issuance | Reject acceptance and require a fresh quote |
| Directed corridor is disabled or changes | Reject acceptance |
| Platform tariff/rate card/agreement changes | Reject acceptance if the selected commercial snapshot no longer matches |
| Each route mode (`LOCAL_DIRECT`, `HUB_ASSISTED`, `END_TO_END`) | Same acceptance revalidation guarantee |
| Partner pricing shared-service migration | Existing customer and integration prices/snapshots remain identical |

## Non-goals

- Changing the pricing formula or customer charge components.
- Changing partner commercial agreements or platform margin policy.
- Replacing Google Maps or adding road-network optimization.
- Enabling currently unsupported billing models.
- Changing route-mode eligibility beyond enforcing existing policy consistently.

## Completion criteria

No item is complete solely because code was changed. Each item requires regression tests that fail before the fix and pass after it. Staging verification remains separate from automated test/CI results.


## Implementation notes

The first implementation introduces `src/modules/geography/parcel-service-zone-resolution.js`. It resolves pickup and destination coordinates only against active service zones whose parent state and country are active and whose parcel-delivery availability is effective at the assessment time. Missing or overlapping boundary matches fail closed. Supplied zone IDs are optional compatibility hints; when present, they must match the resolved IDs.

Integration quote creation persists only server-resolved zone IDs. Customer quote issuance and acceptance use the same coordinate resolution policy. Integration option acceptance now refreshes the agreement and rebuilds the quote assessment for every route mode before selecting an option.

**Verification limitation:** regression tests have been added and mocks updated, but they have not yet been executed in this environment. No test or CI pass is claimed.
