# GEO-08 — Canonical LGA containment for parcel service zones

> **Scoped launch exception (30 November 2026):** The general nationwide verified-dataset requirement remains in force. The only provisional operational exception is Osun State's Ife Central and Osogbo LGAs, under the exact crosswalk digest and fail-closed runtime scope documented in [the Osun provisional parcel geography rollout](geography/osun-provisional-parcel-geography-rollout-2026-11-30.md). No other State or LGA is eligible through this exception. This code path does not mark the source dataset VERIFIED or approve the underlying identity mappings.


## Policy

A parcel ServiceZone with an assigned LGA is operational coverage, not an administrative boundary. Its full Polygon or MultiPolygon must be contained by the canonical LGA geometry in the latest verified Nigerian administrative-boundary dataset.

A state-wide parcel zone may remain the operational fallback. It is not a substitute for the canonical LGA boundary and cannot authorize an LGA-specific polygon that crosses an LGA boundary.

## Enforcement

- Admin activation validates the ServiceZone geometry and resolves the LGA mapping from the verified administrative-boundary dataset.
- Activation fails closed when the dataset is missing, unverified, has incomplete or stale canonical identity mappings, or does not contain the mapped LGA.
- Full polygon containment is evaluated with polygon-clipping area difference. This covers concave polygons, holes and MultiPolygon components rather than relying on vertices or sample points.
- Readiness exposes `canonicalLgaContainment` and blocks LGA zones that are unavailable or outside their canonical LGA.
- Route-pricing coverage eligibility and draft route-option eligibility are false when canonical LGA containment is not valid.
- Activating a zone also checks overlapping active LGA parcel zones. A legacy active LGA zone that fails canonical containment blocks the new activation until corrected or deactivated.
- Parcel booking assessment repeats the whole-polygon containment check against the same verified snapshot, in addition to resolving the pickup and destination coordinates to canonical State/LGA identities. This protects against legacy active zones that predate the activation gate.
- State-wide zones without an LGA assignment are not subjected to LGA polygon containment, but still require valid operational boundaries and the existing State/overlap checks.

## Stable conflict codes

- `ADMIN_BOUNDARY_VERIFICATION_REQUIRED`: no verified administrative dataset is available.
- `APPROVED_IDENTITY_MAPPINGS_REQUIRED` and related resolver reasons: the dataset cannot be reconciled to the current canonical geography snapshot.
- `SERVICE_ZONE_LGA_BOUNDARY_OUTSIDE_CANONICAL`: admin activation rejects a polygon not fully contained by its mapped canonical LGA.
- `SERVICE_ZONE_LGA_BOUNDARY_MISMATCH`: booking assessment rejects a legacy active zone whose full polygon is not contained by the resolved canonical LGA.
- `CANONICAL_LGA_BOUNDARY_UNAVAILABLE` / `SERVICE_ZONE_LGA_BOUNDARY_MISMATCH`: readiness blockers.

## Acceptance tests

Regression coverage includes:
- activation of a valid LGA zone fully contained by its canonical LGA;
- activation rejection when the zone protrudes beyond the canonical LGA even if it fits the state-wide operational fallback;
- readiness blocking a protruding LGA zone;
- booking-time rejection of a legacy active LGA zone whose requested point is inside the LGA but whose full polygon extends outside it;
- preservation of state-wide fallback and non-parcel service behavior.

## Release gate

The source changes and tests are committed, but they are not release-verified until the repository's test suite and CI jobs execute successfully. A GitHub Actions failure before runner allocation is an infrastructure failure, not a passing or failing test result. Do not declare GEO-08 complete or use it as production evidence until CI executes and the production administrative snapshot is verified.
