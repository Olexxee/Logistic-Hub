# Nigeria administrative boundary reference adoption

## Decision

Use the paired GRID3 Nigeria Operational State Boundaries and Operational LGA Boundaries as the first candidate for a **visual administrative reference layer**, subject to the repository's local verification report. Do not describe these as legally gazetted boundaries and do not use them as service-zone polygons or as evidence that Logistic Hub serves an area.

The current seed remains canonical for country/state/LGA identity and database IDs. Geometry is a separate, source-versioned reference dataset. Import must attach to existing state/LGA IDs; it must not create, rename, activate, deactivate, or delete administrative records.

## Source evidence

Both layers are published by GRID3 and use WGS84 (EPSG:4326):

- State layer: [GRID3 NGA Operational State Boundaries](https://services3.arcgis.com/BU6Aadhn6tbBEdyk/ArcGIS/rest/services/NGA_State_Boundaries_V2/FeatureServer/0). It exposes `statename`, `statecode`, and 37 expected state features. GRID3 credits eHealth Africa and Proxy Logics; the source layer reports release September 2020 and data last edited 2022-12-15.
- LGA layer: [GRID3 NGA Operational LGA Boundaries](https://services3.arcgis.com/BU6Aadhn6tbBEdyk/arcgis/rest/services/NGA_LGA_Boundaries_2/FeatureServer/0). It exposes `lganame`, `lgacode`, `statename`, `statecode`, and `amapcode`. Its metadata identifies eHealth Africa as author, release March 2021, last data edit 2024-04-30, and CC BY 4.0.
- GRID3's Nigeria data catalogue currently lists the operational LGA and state layers with December 2020 source vintages: https://grid3.org/geospatial-data-nigeria.
- Attribution: eHealth Africa and Proxy Logics. 2020. Nigeria Operational State and Local Government Area Boundaries. Geo-Referenced Infrastructure and Demographic Data for Development (GRID3). https://grid3.gov.ng/
- License: Creative Commons Attribution 4.0 International: https://creativecommons.org/licenses/by/4.0/

The geoBoundaries Nigeria ADM1/ADM2 release metadata also points to GRID3 and records 37/774 features, but the source history includes an earlier report that mixed-source Nigeria ADM1 and ADM2 layers did not nest. geoBoundaries merged a corrective Nigeria ADM2/ADM3 update in March 2023. For this implementation, acquire the paired source layers directly from GRID3 rather than mixing OCHA COD-AB ADM2 with GRID3 ADM1.

## Data limitations

- These are operational/reference boundaries, not a legal cadastral or gazetted boundary determination.
- Source vintages are not current 2026 survey-grade boundaries. The LGA service's latest data edit is 2024-04-30; the state layer is older.
- CC BY 4.0 requires attribution. Keep the attribution in the manifest and expose it in map help/about content.
- Do not combine these layers with OCHA or another provider's geometry without a separate alignment review.
- Do not use the source layer's service as a production dependency. Download and pin a reviewed snapshot so the map does not change when the provider updates the hosted layer.

## Implementation in this phase

1. `scripts/download-nigeria-boundaries.js` downloads both layers from their pinned FeatureServer endpoints, requests WGS84 GeoJSON, checks layer metadata/required fields/counts, and writes local source files plus a provenance manifest under `data/reference/nigeria/`.
2. `src/modules/geography/nigeria-boundary-verification.js` compares source feature identities to the existing DB records by state name and by (state name, LGA name). It validates GeoJSON geometry type, coordinate ranges, ring closure, and non-zero ring area.
3. `scripts/verify-nigeria-boundaries.js` runs a SELECT-only database audit against the local downloaded files. It does not mutate the database.
4. Automated tests cover matching, missing parent matches, duplicate source features, malformed rings, and FCT aliasing.

## Import gate — not included in this phase

Do not create a geometry table or attach geometry to State/LGA until all of the following pass:

- Exact 37/774 feature counts and all features uniquely match existing records.
- The six FCT Area Councils are included within 774.
- All geometries pass a full GIS validity check (self-intersections, ring containment, multipolygon overlap, antimeridian handling and cross-layer state/LGA nesting).
- A human review compares the full Nigeria outline and selected difficult/coastal/border LGAs against an independent authoritative source.
- Snapshot hashes, retrieval timestamp, source metadata, license, attribution and source version are recorded.
- The import is idempotent and preserves all existing country/state/LGA IDs.
- The reference polygons remain separate from `ServiceZone.boundaryGeoJson`, which represents operator-defined service coverage.

Until this gate passes, the map should label the geometry as an administrative reference overlay and must not infer operational serviceability from it.
