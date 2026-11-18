# Nigeria administrative polygon reference storage

The existing Country, State and LGA records remain the canonical INEC-validated application geography. GRID3 polygons are stored as a separate, versioned reference dataset. This phase deliberately does not reconcile or rename canonical names and does not assign polygons to canonical State/LGA IDs.

## Storage
- `AdministrativeBoundaryDataset`: source key, content-derived version, license, attribution, retrieval time and full manifest.
- `AdministrativeBoundaryFeature`: original source feature ID/name/code, parent source identity, GeoJSON geometry and geometry checksum.
- No State/LGA foreign key is created until a separately reviewed spatial identity mapping exists.
- `ServiceZone.boundaryGeoJson` remains independent and is never changed by this import.

## Commands
`npm run db:download:nigeria-boundaries`
`npm run db:import:nigeria-boundaries` (dry-run; no writes)
`npm run db:import:nigeria-boundaries -- --apply` (persist snapshot)
For production, require both flags:
`npm run db:import:nigeria-boundaries -- --apply --confirm-production`

Deploy the Prisma migration before running the import. The import verifies source file hashes, exact 37/774 feature counts, six FCT Area Councils, unique source IDs, Polygon/MultiPolygon geometry, WGS84 ranges, closed rings and non-zero ring area. It is idempotent for a source version and replaces only rows belonging to that exact dataset version in a transaction.

## Explicit limitations
This is structural validation, not full topology certification. Self-intersection, hole containment, geometry validity and LGA-within-state nesting remain pending. Imported polygons are reference-only and must not drive booking serviceability, coverage or operational decisions. Complete GIS QA and human map review are required before the frontend exposes them as administrative selection overlays.

## Attribution
eHealth Africa and Proxy Logics. 2020. Nigeria Operational State and Local Government Area Boundaries. Geo-Referenced Infrastructure and Demographic Data for Development (GRID3). https://grid3.gov.ng/
License: CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
