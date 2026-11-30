# GEO-08 — Canonical LGA containment for parcel service zones

## Policy

A parcel ServiceZone with an assigned LGA is operational coverage, not an administrative boundary. Its full Polygon or MultiPolygon must be contained by the canonical LGA geometry loaded from either the latest fully verified Nigerian administrative-boundary dataset or an explicitly enabled, hash-pinned provisional operational scope for that State.

A state-wide parcel zone may remain the operational fallback. It is not a substitute for the canonical LGA boundary and cannot authorize an LGA-specific polygon that crosses an LGA boundary.

## Enforcement

- Admin activation validates the ServiceZone geometry and resolves the LGA mapping from the verified dataset or the explicit State-scoped provisional resolver.
- Activation fails closed when neither a verified dataset nor an enabled provisional State scope is available, or when the selected scope, crosswalk digest, canonical snapshot, mapping evidence, source geometry hash, parent hierarchy or LGA coverage is incomplete or stale.
- Full polygon containment is evaluated with polygon-clipping area difference. This covers concave polygons, holes and MultiPolygon components rather than relying on vertices or sample points.
- Readiness exposes `canonicalLgaContainment` and blocks LGA zones that are unavailable or outside their canonical LGA.
- Route-pricing coverage eligibility and draft route-option eligibility are false when canonical LGA containment is not valid.
- Activating a zone also checks overlapping active LGA parcel zones. A legacy active LGA zone that fails canonical containment blocks the new activation until corrected or deactivated.
- Parcel booking assessment repeats the whole-polygon containment check against the same operational snapshot, in addition to resolving the pickup and destination coordinates to canonical State/LGA identities. A provisional snapshot resolves only within its enabled State scope. This protects against legacy active zones that predate the activation gate.
- State-wide zones without an LGA assignment are not subjected to LGA polygon containment, but still require valid operational boundaries and the existing State/overlap checks.

## Stable conflict codes

- `ADMIN_BOUNDARY_VERIFICATION_REQUIRED`: no verified dataset or enabled provisional State scope is available.
- `PROVISIONAL_OPERATIONAL_SCOPE_REQUIRED` / `PROVISIONAL_OPERATIONAL_SCOPE_STALE_OR_UNSUPPORTED`: provisional use is absent, stale, or outside the explicit rollout allowlist.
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

The source changes and tests are committed, but they are not release-verified until the repository's test suite and CI jobs execute successfully. A GitHub Actions failure before runner allocation is an infrastructure failure, not a passing or failing test result. Do not declare the nationwide verified-geography path complete until CI executes and the full production dataset is attested. The Osun provisional path is a separately approved, hash-pinned operational exception; it must not be described as legal certification or nationwide verification.
