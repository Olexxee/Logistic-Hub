# Parcel booking administrative coordinate validation

New parcel booking drafts require both pickup and destination coordinates to resolve against the latest VERIFIED GRID3 administrative boundary dataset.

## Resolution sequence

1. Resolve pickup and destination against active ServiceZone polygons. This determines operational coverage and the service zones used by pricing and routing.
2. Load the latest VERIFIED GRID3 dataset, its boundary features, approved State/LGA mappings, and the canonical Nigeria State/LGA snapshot.
3. Recompute the canonical geography snapshot digest and prepare the administrative resolver. The resolver rejects incomplete/stale mappings, invalid geometries, ambiguous parent relationships, and invalid dataset attestations.
4. Resolve both coordinates independently to exactly one canonical State and LGA.
5. If the request supplies State/LGA IDs, verify the selected pair exists and equals the administrative coordinate result.
6. Persist the dataset ID, source version, canonical snapshot key, resolved canonical IDs, and exact source feature IDs in the booking creation event metadata.

## Separation of concerns

- GRID3 administrative polygons establish administrative identity.
- ServiceZone.boundaryGeoJson establishes operational coverage.
- ServiceZone.stateId and ServiceZone.lgaId are not used as evidence that a coordinate belongs to a selected administrative State/LGA.

## Fail-closed behavior

If there is no VERIFIED dataset, complete approved mappings, current canonical snapshot, unique coordinate match, or valid geometry, booking creation fails with an administrative boundary validation conflict. The caller cannot bypass this requirement by omitting the optional State/LGA IDs; both coordinates are always resolved.

The existing idempotency replay path remains unchanged: a valid replay returns the previously created booking and does not create a second booking.

## Operational prerequisite

The GRID3 dataset must first be acquired, reconciled against the canonical seed, explicitly reviewed, imported, and attested. The LGA gap review generator produces candidate review rows only; it does not approve or persist mappings. Until attestation is complete, new parcel booking creation is intentionally unavailable.