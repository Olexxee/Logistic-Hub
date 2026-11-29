# ADM-10I — Revalidate hub boundary at activation

## Defect

Hub creation and profile updates validate the hub point against the selected service-zone boundary. The activation path previously checked that the zone and parcel availability were active, but did not re-evaluate the hub point against the current stored boundary. A later service-zone geometry change could therefore make a previously valid pending hub geographically invalid without blocking activation.

## Change

- Revalidate the current service-zone Polygon/MultiPolygon at every transition to ACTIVE.
- Reject missing or invalid current geometry with `HUB_SERVICE_ZONE_BOUNDARY_INVALID`.
- Reject a hub coordinate outside the current boundary with `HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY`.
- Perform the checks inside the existing Serializable lifecycle transaction, before status update or audit write.
- Preserve boundary points as valid and preserve existing partner, manager, availability, operator-verification, opening-hours, capacity and closure guards.

## Regression coverage

- Valid current boundary that no longer contains the hub: activation rejected; no status update or audit write.
- Missing/invalid current boundary: activation rejected; no status update.
- Existing successful activation tests continue to cover an in-boundary hub.

## Verification status

Tests and API/database validators have not been executed in this environment. This PR is a focused backend correction and must not be treated as verified until the focused hub tests, full backend suite, Prisma validation and API validation pass.

No schema migration, production data mutation, deployment or frontend change is included.
