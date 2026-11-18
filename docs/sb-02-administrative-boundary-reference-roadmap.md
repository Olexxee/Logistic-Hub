# SB-02 — Administrative Boundary Reference and Service-Zone Boundary Management

**Status:** GRID3 reference dataset downloaded and imported. SB-02A integrity verification passed on the persisted 811-feature snapshot. SB-02B scalable shared-validator update is in review; full topology acceptance remains dependent on the rerun report. Spatial hierarchy validation and frontend consumption remain open.  
**Last reconciled:** 18 November 2026  
**Scope:** Backend reference-data integrity, validation and read APIs; strict separation from canonical Nigeria geography and operational service zones.

## 1. Current verified position

The canonical Nigeria geography remains the existing INEC/OCHA-based dataset documented in [Nigeria Geography Reference Data](./nigeria-geography-reference-data.md). Its country, 37 state-level units and 774 LGAs/FCT Area Councils are not being replaced, renamed, reseeded or re-keyed.

A separate GRID3 operational-boundary reference dataset has been downloaded and imported into the dedicated models:

- `AdministrativeBoundaryDataset`
- `AdministrativeBoundaryFeature`

The operator confirmed that both models and their data are visible in Prisma Studio. The import manifest identifies 37 state features and 774 LGA features (811 total), EPSG:4326, CC BY 4.0, and the GRID3 attribution recorded in the manifest. The content-derived version is:

```text
78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9
```

Prisma Studio visibility is evidence that rows exist, not a substitute for a repeatable integrity report. Exact persisted counts, dataset-to-feature association, duplicate detection and geometry digests still need automated verification.

### Source identity and authority

GRID3 is a geometry provider for administrative reference display and boundary reconciliation. It is not a gazetted legal boundary source and is not an operational service-zone dataset.

- States source layer: GRID3 Nigeria State Boundaries V2.
- LGA source layer: GRID3 Nigeria LGA Boundaries 2.
- Source identifiers include state `statecode`, LGA `lgacode`, and LGA parent `statecode`.
- Source names are display/provenance attributes, not join authority.
- GRID3 state/LGA source codes are not canonical Logistic Hub State/LGA IDs.

**Never join or reconcile the GRID3 features to canonical State/LGA records by fuzzy name matching. Never rename, replace, deactivate, reactivate or re-key canonical geography to force a match.** Any future canonical identity mapping requires a separately reviewed, explicit mapping table and human-reviewed evidence; it is not part of SB-02.

## 2. Data model boundaries

Keep three datasets conceptually and physically distinct:

1. **Canonical geography:** existing `Country`, `State`, `LGA` records used by Logistic Hub workflows.
2. **Administrative reference geometry:** versioned `AdministrativeBoundaryDataset` and `AdministrativeBoundaryFeature` records imported from GRID3.
3. **Operational coverage:** `ServiceZone.boundaryGeoJson` and its independent activation, availability, pricing, hub and driver-coverage controls.

Reference features must not have implicit foreign-key relationships to canonical State/LGA records. Do not copy reference geometry into `ServiceZone` during import. Do not let reference dataset activation, publication or validation activate a state, service zone, service availability, hub, partner or driver coverage.

An operational zone may use a reference polygon as the initial geometry for a new draft, but that must be an explicit copy into a separate ServiceZone mutation. Subsequent edits to the service zone must never mutate the source feature or its dataset version.

## 3. Backend implementation work

### SB-02A — Persisted dataset integrity and import verification

**Implemented and merged in PR #241; production report verified on 18 November 2026.** The operator supplied a read-only report for dataset `cmwlpkm660000wbik0jxtj3do`: 37 states, 774 LGAs, 811 total, 811 matching geometry hashes, zero missing hashes and no findings. Canonical records and ServiceZones were unchanged. The report is scoped to one content-derived dataset version and checks persisted counts, dataset association, duplicate source identities, source-code presence, FCT count, provenance and stored geometry digests. It does not mutate canonical geography or ServiceZones. CI is the acceptance gate; do not treat the implementation as complete until its tests pass on the final PR head.

Geometry digests are being standardized using recursively key-sorted JSON serialization because PostgreSQL JSONB does not guarantee preservation of input object-key order. **The currently imported rows were created using the previous serialization.** After the importer with canonical serialization is deployed, the same source snapshot must be re-imported to refresh stored digests before the new integrity command can pass. That re-import is a transactional replacement of the 811 features for the same dataset version; obtain explicit production-write approval before running it.

The command reports:

- dataset source key, content-derived version, source URL, licence, attribution and retrieval timestamp;
- exact feature counts by level: 37 STATE, 774 LGA, 811 total;
- exactly one expected feature for each source identity within the imported dataset version;
- no duplicate `sourceFeatureId` for the same dataset and level;
- every feature references the expected dataset;
- geometry digest matches the stored geometry representation and the manifest/file hashes where source files are available;
- expected source codes and parent source codes are present and non-ambiguous;
- six FCT Area Council records are included in the LGA-level total;
- no writes or changes to canonical geography or ServiceZone records.

The report must distinguish missing, duplicate, malformed, unexpected and unverified records. A successful import command must print a post-transaction result with persisted counts and version; do not report preflight values as proof of database mutation.

Tests must cover repeated import/idempotency, partial failure rollback, wrong manifest hash, duplicate source IDs, unexpected counts, missing parent source code and dataset-version isolation.

### SB-02B — Full geometry validity and topology

**Read-only diagnostics are implemented; scalable validation update is in review. Acceptance remains open until all 811 features pass.** The read-only report reuses `src/modules/geography/geojson-boundary.js`, the same Polygon/MultiPolygon engine used by GEO-03 coordinate resolution and GEO-04 service-zone readiness. It does not introduce a second geometry engine or mutate source rows. Run it with `npm run db:verify:nigeria-boundary-topology`. The report includes validator version, dataset version, per-feature status and findings; results are reproducible and recomputed rather than persisted over source records. The default terminal output is intentionally concise (outcome, dataset version, counts and up to ten actionable findings); pass `--json` to print the complete provenance and per-feature report.

The shared validator checks and reports:

- malformed coordinate nesting, non-finite values and out-of-range longitude/latitude;
- rings with fewer than four positions or unclosed rings;
- zero-area or degenerate rings;
- self-intersections and self-touching rings;
- holes outside their exterior ring, holes intersecting the shell, and invalid/overlapping holes;
- invalid MultiPolygon component relationships, including unintended overlaps or duplicate components;
- invalid geometry collections or unsupported geometry types.

**Scalable validation update:** segment checks use longitude-sorted sweep processing with bounding-box pruning rather than unconditional pairwise comparisons. Safety limits are 500,000 positions and 5,000,000 candidate segment comparisons per geometry; exceeding either produces `UNVERIFIED` / `VALIDATION_COMPLEXITY_LIMIT`. Isolated point contacts between MultiPolygon components are permitted, while interior overlap and shared boundary segments are rejected. The engine retains planar longitude/latitude arithmetic with a 1e-12 coordinate epsilon and does not certify geodesic topology or antimeridian-crossing geometries.

Preserve source geometry. Validation must produce findings and status; it must not silently repair, simplify, snap, close, reorder or otherwise rewrite imported source coordinates. Any proposed repair belongs in a separately versioned derived artifact with explicit provenance and review.

Reuse and audit the maintained geometry implementation already used by GEO-03/GEO-04 where appropriate. Do not introduce a second subtly different validity engine. Document the library, version, precision model, edge semantics and known limitations. Do not add PostGIS merely because the geometry is stored as JSON; any PostGIS decision requires a separate architecture and hosted-database capability review.

Persist or reproducibly compute validation results with a validator version so a future validator upgrade does not overwrite the source dataset or disguise which rules were applied. A feature is not topology-valid merely because it passed the importer's structural checks.

### SB-02C — Spatial hierarchy validation

Validate the GRID3 hierarchy using source identifiers, not names:

- Each LGA's source `statecode` must resolve to exactly one state feature's `statecode` within the same dataset version.
- The LGA geometry must be spatially contained by its declared parent state geometry, subject only to a documented numerical tolerance.
- Report features outside their parent, features spanning multiple state polygons, unmatched parent codes, duplicate parent codes and borderline/tolerance cases separately.
- Validate all 774 LGA-level features, including all six FCT Area Councils.
- Do not auto-assign an LGA to a different parent because its geometry appears closer to another state.
- Do not infer canonical State/LGA identity from this test.

A hierarchy failure is a review finding, not permission to edit source attributes or canonical geography. The release report must include counts and feature-level diagnostics so an operator can inspect exceptions.

### SB-02D — Admin read-only reference API

After integrity and validation contracts are stable, expose an ADMIN-authorized, read-only API for the reference dataset. Final paths and DTOs must be reconciled with the existing route conventions and OpenAPI before implementation.

Required capabilities:

- list available dataset versions and provenance/validation summaries;
- retrieve a dataset's state or LGA reference features, filtered by level and parent source code;
- retrieve one feature by stable source feature ID;
- support bounded pagination and/or geographic viewport filtering so the browser never downloads all 811 detailed geometries by default;
- return source display labels, source codes, parent source codes, geometry, dataset version, attribution and validation status;
- clearly mark topology/hierarchy validation as pending, passed or failed, including validator version and findings summary.

The endpoints must not mutate reference data, canonical geography, service zones or operational availability. They must not expose private operational data. Authorization must be enforced server-side; hiding the UI is not authorization.

Do not add a GRID3-to-canonical identity join to these endpoints. If the UI needs canonical state context, obtain it from the existing canonical geography APIs and keep the two sources explicitly separate until a reviewed mapping exists.

### SB-02E — Service-zone boundary API contract

Audit the existing `ServiceZone.boundaryGeoJson` contract and current GEO-03/GEO-04 geometry behavior before changing it. Define a canonical accepted GeoJSON shape and server-side validation response.

- Support only the geometry types the operational resolver actually handles (currently Polygon/MultiPolygon according to GEO-04).
- Validate every create/update on the server.
- Preserve draft/edit capability without granting serviceability.
- Record before/after boundary snapshots and an audit reason for high-impact edits.
- Return explicit boundary validation status and actionable error codes.
- Keep overlap/touching semantics consistent with GEO-03 and GEO-04.
- Do not make driver coverage a universal zone-activation blocker; it remains a separately reported operational readiness signal unless the specific service workflow requires it.

A copied reference polygon is only a client-supplied draft geometry. The backend must validate it again and must not trust the source feature's status as a substitute for operational-zone validation.

## 4. Frontend contract and expected backend response

The frontend must consume the reference API as a read-only layer. Do not build the UI against locally bundled GeoJSON files, hard-coded GRID3 feature data, or guessed endpoint paths.

Reference geometry responses need stable source feature identity, source codes, parent source code, dataset/version metadata, geometry, attribution and validation status. Service-zone create/update remains a separate mutation using the operational ServiceZone contract.

## 5. Backend tests and acceptance

- [x] Read-only persisted integrity report and verification command implemented (PR #241).
- [ ] Re-import the unchanged source snapshot with canonical geometry hashing and verify all 811 persisted hashes.
- [ ] Persisted dataset integrity report returns the expected 37/774/811 counts for the selected version.
- [ ] Source feature uniqueness and dataset association are verified.
- [ ] Manifest hashes and stored geometry digests are checked.
- [ ] SB-02B topology report passes for all 37 state and 774 LGA features; no invalid or complexity-limited features remain.
- [x] Initial read-only topology report and per-feature diagnostic command added; reuses the GEO-03/GEO-04 geometry engine and reports complexity-budget exceptions as unverified.
- [ ] Parent hierarchy checks use source codes and geometry containment, not names.
- [ ] Validation findings do not mutate source geometry.
- [ ] Reference APIs are ADMIN-authorized, read-only, paginated/viewport-bounded and documented in OpenAPI.
- [ ] ServiceZone boundary validation is consistent with GEO-03/GEO-04.
- [ ] Regression tests prove no canonical State/LGA, ServiceZone, availability, hub or coverage mutation occurs during reference import/validation/read.
- [ ] Importer prints a final persisted outcome distinct from preflight.
- [ ] CI passes on the exact PR head; production data changes require separate explicit authorization.

## 6. Explicit exclusions

SB-02 does not authorize:

- replacing or reseeding canonical Nigeria geography;
- fuzzy name matching or automatic GRID3-to-canonical identity mapping;
- automatic geometry repair or simplification;
- copying polygons into active ServiceZones;
- activating states, zones or service availability;
- changing booking, quote, dispatch, hub or payment behavior;
- claiming legal boundary accuracy;
- deploying a new spatial database extension without a separate decision.

## 7. Delivery sequence

| Slice | Deliverable | Dependency |
|---|---|---|
| SB-02A | Persisted dataset integrity and import verification | Imported dataset |
| SB-02B | Read-only topology diagnostics; full acceptance requires all 811 features valid and within engine limits | SB-02A |
| SB-02C | Source-code hierarchy and spatial containment validation | SB-02A, SB-02B |
| SB-02D | ADMIN read-only reference API and OpenAPI | SB-02A; expose validation state from SB-02B/C |
| SB-02E | ServiceZone boundary contract alignment and tests | Existing GEO-03/GEO-04 audit |
| SB-02F | Staging acceptance and operational handoff | SB-02A–E |

**Release gate:** no administrative overlay or LGA-to-zone draft action should be presented as validated until the dataset integrity, topology and hierarchy reports are complete and reviewed. The source polygons may be inspected in a restricted diagnostic environment before then, but must be labelled unvalidated reference data.
