# Nigeria administrative coordinate resolution

## Separation of concerns

Administrative identity and operational coverage are independent:

- `AdministrativeBoundaryFeature` geometry identifies the canonical Nigerian State and LGA through explicit, approved identity mappings.
- `ServiceZone.boundaryGeoJson` identifies whether Logistic Hub currently serves a coordinate and which operational zone applies.
- A ServiceZone's `stateId` and `lgaId` are not evidence of administrative identity.

## Dataset verification gate

`AdministrativeBoundaryDataset.verificationStatus` defaults to `PENDING`. The resolver only accepts a dataset with:

- `verificationStatus = VERIFIED`
- `verifiedAt` populated
- a 64-character lowercase SHA-256 `verificationReportSha256`
- complete, unique, approved State and LGA mappings for that exact dataset
- mappings pinned to the expected canonical geography snapshot
- LGA parent source codes that resolve to exactly one State feature, with matching canonical State IDs

The database check constraint requires the attestation fields to be present only for VERIFIED datasets. The feature/mapping data must be treated as immutable after attestation; any future mutation path must invalidate the attestation before changing the data. Do not manually set the status to VERIFIED.

## Coordinate resolution

`prepareNigeriaAdministrativeBoundaries` validates the dataset gate, mapping completeness, source hierarchy and each Polygon/MultiPolygon geometry before preparing it for lookups.

`resolveNigeriaAdministrativePoint`:

- accepts WGS84 longitude/latitude;
- resolves one canonical State and one canonical LGA;
- rejects invalid coordinates and points outside the boundary set;
- fails closed when more than one State or LGA matches, including shared-boundary ambiguity;
- verifies the resolved LGA's canonical State agrees with the State polygon.

It does not read or accept ServiceZone data. Booking integration must run this resolver independently from operational ServiceZone coverage resolution.

## Current implementation boundary

This phase adds the dataset attestation fields, the fail-closed resolver and focused local tests. It does not import or approve mappings, attest any real dataset, change booking behavior, mutate production data, or run migrations. Booking integration is intentionally gated on a separate verification/attestation workflow and local test review.

## Local verification

```bash
npm run test:nigeria-administrative-coordinate-resolution
npm run test:nigeria-boundary-crosswalk
```

The focused resolver tests use synthetic polygons and do not establish that the GRID3 production dataset is correctly mapped or topologically sound.
