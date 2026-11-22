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

## Controlled dataset attestation

Run the review report after importing the exact GRID3 release and approving all 37 State and 774 LGA identity mappings:

```bash
npm run db:attest:nigeria-boundaries
```

The command verifies the downloaded source-file hashes against the manifest, selects the exact dataset version, reconstructs the expected imported feature inventory from those source files, and compares every stored source feature ID, source code, parent code, source name and geometry digest against that inventory. It then checks every stored geometry with the repository's Polygon/MultiPolygon topology validator, validates mapping provenance/reviewer metadata and canonical parent hierarchy, and screens every LGA ring vertex and segment midpoint against its mapped parent State polygon. It emits a complete State/LGA review matrix containing source identifiers, canonical IDs and labels, mapping evidence, reviewer metadata and geometry digests, plus a report SHA-256. Report generation never writes an attestation.

The LGA containment check is a screening check, not a formal mathematical proof that every edge is contained. A report can only become a human-attestation candidate; it does not certify legal boundaries.

After reviewing the full report, an active ADMIN reviewer must explicitly attest to that exact report digest:

```bash
node scripts/attest-nigeria-boundary-dataset.js --approve --reviewer-user-id=<ACTIVE_ADMIN_ID> --report-sha256=<REVIEWED_REPORT_SHA256>
```

The approval command confirms the reviewer is an active ADMIN and uses a conditional update inside a serializable transaction, matching the dataset's exact monotonic `verificationRevision`, `updatedAt`, source version and `PENDING` status captured when the report was generated. Database triggers increment the revision, update the timestamp and clear the attestation whenever a feature or mapping is inserted, updated or deleted. A separate canonical-geography trigger invalidates all GRID3 dataset attestations when a Nigerian State or LGA row is inserted, updated or deleted. The approval transaction also recomputes the canonical State/LGA snapshot digest before committing. If the boundary, mapping, or canonical snapshot changed after review, approval fails; canonical changes after approval invalidate the VERIFIED status.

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
