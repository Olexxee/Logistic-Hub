# SB-02 — Administrative Boundary Reference and Service-Zone Boundary Management

**Status:** SB-02A persisted integrity verified; SB-02B topology verified; SB-02C source-code hierarchy verified by live-source CI; SB-02D read-only LGA overlap and sampled-gap diagnostics merged (PR #247), with candidate-coordinate review in progress. Exact gap-free coverage certification and reference API/frontend consumption remain open.  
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

Prisma Studio visibility was not treated as proof of correctness. The operator-supplied SB-02A report verified persisted counts, dataset-to-feature association, duplicate detection and geometry digests.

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

Geometry digests use recursively key-sorted JSON serialization because PostgreSQL JSONB does not guarantee preservation of input object-key order. The operator re-imported the unchanged source snapshot after this canonical serialization was introduced; the subsequent persisted integrity report returned 811 matching hashes and zero findings. Re-import remains a deliberate production write and must not be repeated without a reason and explicit authorization.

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

**Implemented and merged in PR #244; SB-02B production acceptance passed.** The operator supplied a read-only report with 37/37 states and 774/774 LGAs valid (811/811 total), zero invalid, zero unverified and zero findings, using `geojson-boundary/2.0.0`. The read-only report reuses `src/modules/geography/geojson-boundary.js`, the same Polygon/MultiPolygon engine used by GEO-03 coordinate resolution and GEO-04 service-zone readiness. It does not introduce a second geometry engine or mutate source rows. Run it with `npm run db:verify:nigeria-boundary-topology`. The report includes validator version, dataset version, per-feature status and findings; results are reproducible and recomputed rather than persisted over source records. The default terminal output is intentionally concise (outcome, dataset version, counts and up to ten actionable findings); pass `--json` to print the complete provenance and per-feature report.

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

**Read-only implementation added in PR review; production acceptance is pending the first run.** Run `npm run db:verify:nigeria-boundary-hierarchy`; use `--json` for the full report. The command reads only the selected persisted GRID3 dataset version and does not write to the database.

The validator:

- Resolves each LGA's `parentSourceCode` to exactly one STATE `sourceCode` in the same dataset version. Source names are display-only and are never used to resolve identity.
- Marks missing, unmatched and duplicate parent codes as `UNVERIFIED`; it never guesses or auto-assigns a different parent.
- Checks LGA ring vertices and segment midpoints against the declared parent geometry and detects proper LGA/parent boundary crossings. An outside sample or crossing is `INVALID`.
- Checks spatial overlap with non-parent state polygons and reports `LGA_SPANS_MULTIPLE_STATE_POLYGONS` when the LGA extends into another state.
- Allows shared parent/child boundary segments and point contacts. These are reported separately as informational `PARENT_BOUNDARY_CONTACT` notices and do not fail containment.
- Uses a documented planar-coordinate epsilon of `1e-12`; exceeding the 5,000,000 segment-candidate budget or encountering invalid source geometry yields `UNVERIFIED`, never a pass.
- Reports all LGA-level features individually, including the six FCT Area Councils, and fails acceptance unless exactly 37 states and 774 LGAs are present and all 774 LGAs are valid with zero invalid/unverified results.

This is a deterministic diagnostic, not legal-boundary certification. It does not prove gap-free or overlap-free coverage among all LGAs, and it does not establish canonical State/LGA identity. A hierarchy failure is a review finding, not permission to edit source attributes, source geometry or canonical geography.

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
- [x] Re-import the unchanged source snapshot with canonical geometry hashing and verify all 811 persisted hashes (operator-supplied SB-02A report).
- [x] Persisted dataset integrity report returns the expected 37/774/811 counts for the selected version (operator-supplied SB-02A report).
- [ ] Source feature uniqueness and dataset association are verified.
- [ ] Manifest hashes and stored geometry digests are checked.
- [ ] SB-02B topology report passes for all 37 state and 774 LGA features; no invalid or complexity-limited features remain.
- [x] Read-only topology report and per-feature diagnostic command added; reuses the GEO-03/GEO-04 geometry engine and reports complexity-budget exceptions as unverified.
- [x] SB-02B operator-supplied production report verifies all 811 features with zero invalid, unverified or findings.
- [ ] Parent hierarchy checks use source codes and geometry containment, not names; SB-02C code is implemented, but the production report must show 774/774 valid and zero invalid/unverified.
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
| SB-02B | Read-only topology diagnostics; production report verified all 811 features | SB-02A |
| SB-02C | Source-code hierarchy and spatial containment validation; implementation in PR review, production report pending | SB-02A, SB-02B |
| SB-02D | ADMIN read-only reference API and OpenAPI | SB-02A; expose validation state from SB-02B/C |
| SB-02E | ServiceZone boundary contract alignment and tests | Existing GEO-03/GEO-04 audit |
| SB-02F | Staging acceptance and operational handoff | SB-02A–E |

**Release gate:** no administrative overlay or LGA-to-zone draft action should be presented as validated until the dataset integrity, topology and hierarchy reports are complete and reviewed. The source polygons may be inspected in a restricted diagnostic environment before then, but must be labelled unvalidated reference data.


### SB-02D — LGA-to-LGA coverage integrity (diagnostic)

**Implemented and merged in PR #247. Candidate-coordinate review is a follow-up diagnostic enhancement.** The read-only coverage report groups LGA features by their exact GRID3 parent state source code and performs:

- Per-state LGA pair candidate pruning using a longitude-sorted bounding-box sweep.
- Positive-area overlap detection using proper boundary crossings, interior-point classification and exact duplicate-geometry detection. Shared edges and isolated point contacts are not overlap findings.
- Deterministic 0.05-degree interior sampling of each state polygon. Samples not covered by any LGA assigned to that state are reported as **gap candidates**, not polygonized gaps.
- Explicit complexity limits; affected states become UNVERIFIED rather than silently passing.
- Dataset provenance, validator version, per-state findings, and read-only scope flags.

Run against the imported dataset with:

~~~bash
npm run db:verify:nigeria-boundary-coverage
~~~

Use `--json` for the complete report.

**Important limitation:** sampled gap detection is not a mathematical proof of complete coverage. A zero uncovered-sample count does not mean there are no gaps smaller than the sample spacing. An uncovered sample is a location to investigate, not a definitive gap polygon. Coastlines, islands, enclaves, water and source precision require review. This phase deliberately does not claim `coverageCertified=true`, perform polygon repair, or modify canonical geography or ServiceZones.

Automated tests cover adjacent polygons sharing an edge, positive-area overlap, identical polygons, uncovered sample candidates and missing-dataset failure. Live-source execution must report overlap findings and sampled candidates before any stronger coverage claim is made. A robust polygon-union/difference implementation with an explicit precision model is still required before exact gap-area certification can be considered complete.


### SB-02D candidate-coordinate review

The first live-source run on the imported GRID3 content version reported zero positive-area LGA overlap pairs and seven uncovered sample points across the state polygons. These are not confirmed gaps. The sampling grid is deliberately coarse (0.05 degrees), and coastal geometry, islands, enclaves, source precision, and differences between the state and LGA source layers can produce candidates.

The follow-up diagnostic enhancement retains up to 100 candidate coordinates per state and prints each candidate's state source code/name, total uncovered sample count, and longitude/latitude. It also identifies the nearest assigned LGA boundary and reports an approximate local equirectangular distance in metres. If more than 100 candidates occur in a state, the output explicitly marks the coordinate list as truncated. Candidate coordinates and proximity results are deterministic for a fixed source snapshot and validator version.

Review each candidate against:
- the parent state's actual polygon interior and the LGA layer's spatial extent;
- nearby LGA polygon boundaries and whether the candidate falls in water, coastline, an island, or an enclave;
- source-layer vintage/precision and any mismatch between the state and LGA layers.

Do not automatically close gaps, expand polygons, snap boundaries, or change canonical geography. A candidate should only become a confirmed source-data defect after independent geometry inspection. Nearest-LGA distances are local planar approximations, not geodesic measurements, and a nearest boundary is not proof that the intervening area is land or an administrative gap. The diagnostic still does not compute exact gap polygons; do not infer a gap area from the candidate coordinate or distance. Any exact gap-area claim requires a separately reviewed polygon union/difference method and precision model.


#### First candidate review output — GRID3 content version `78873f2e…-e7c307ce…`

The live-source diagnostic found seven uncovered sample points, all within the Lagos parent-state polygon. No LGA interior-overlap pairs were detected. Nearest LGA boundary distances below are approximate local-planar distances:

| Longitude | Latitude | Nearest LGA boundary | Approx. distance |
|---:|---:|---|---:|
| 3.42383079 | 6.49282553 | Lagos Mainland | 2,587.3 m |
| 3.47383079 | 6.49282553 | Eti Osa | 2,698.4 m |
| 3.52383079 | 6.49282553 | Ikorodu | 2,292.6 m |
| 3.57383079 | 6.49282553 | Eti Osa | 318.1 m |
| 3.42383079 | 6.54282553 | Kosofe | 1,848.5 m |
| 3.62383079 | 6.54282553 | Ikorodu | 64.5 m |
| 3.47383079 | 6.59282553 | Ikorodu | 823.2 m |

The Lagos State Resilience Strategy describes Lagos as an island/creek/lagoon environment and reports substantial waterbody and wetland coverage (2020, *Lagos Resilience Strategy*, “Geographical and Spatial Context”, pp. 18–19: https://lasbca.lagosstate.gov.ng/wp-content/uploads/2021/05/Lagos_Resilience_Strategy.pdf). This makes water/wetland omission a credible hypothesis, not a finding about these seven coordinates. The nearest-LGA distances also show that some candidates are close to an LGA boundary while others are 2.3–2.7 km away. None should be labelled a confirmed land gap until the coordinates are overlaid against an independent land/water reference and the exact source polygons are visually inspected.

The live-source run remains diagnostic only: 37 states and 774 LGAs processed, zero overlap pairs, zero invalid/unverified states, seven uncovered samples, and `coverageCertified=false`. No source, canonical geography or ServiceZone records were changed.


### Independent land-cover screen — Lagos candidate points

The seven sampled candidates are pinned to the exact GRID3 content version shown above and screened against the ESA WorldCover 10 m 2021 v200 COG tile `N06E003`. The script `scripts/screen-nigeria-lga-gap-candidates-worldcover.py` reads the centre pixel and class histograms within approximate 50 m, 250 m and 1,000 m neighbourhood radii. It reports the raw class codes, percentages, product provenance, license and attribution. It is a read-only diagnostic and is run in CI.

Relevant WorldCover classes are 80 (permanent water), 90 (herbaceous wetland) and 95 (mangroves). These classes provide environmental context only: water/wetland classification is not proof that an area is outside an administrative LGA, and non-water classes are not proof of a missing administrative polygon. WorldCover 2021 v200 has a reported global overall accuracy of 76.7%; local class errors are possible. The dataset is from 2021, while GRID3 boundaries have a different source vintage. Do not infer present-day land use or legal boundary authority from this overlay.

Run locally with Python 3.12 and `rasterio==1.4.3`:

~~~bash
python scripts/screen-nigeria-lga-gap-candidates-worldcover.py
~~~

The optional first argument must equal the pinned GRID3 source version. The script intentionally fails if the source version, raster CRS/band count, or candidate-to-tile coverage does not match expectations. It does not change the GRID3 source, canonical geography, or ServiceZones. Its report always keeps `coverageCertified=false`. A human must inspect the point locations, raster neighbourhoods and original polygons before classifying any candidate as water, wetland, land gap or source-layer mismatch.

## Map implementation stop point and deferred handoff (18 November 2026)

The Lagos residual polygon evidence phase is complete through the merged PR #265 assessment workflow. **The in-application map implementation is intentionally paused here.** This is a scope boundary, not a claim that a usable product map or human-review workflow has shipped.

Completed evidence preparation is documented in [Lagos residual review map README](./LAGOS_RESIDUAL_REVIEW_MAP_README.md): the full Lagos residual geometry and its WorldCover zonal summary are preserved separately from the 1,568 candidate polygons carrying compiled multi-sensor evidence. Geometry QA, evidence joins and provenance checks are automated. The GeoJSON artefacts are available for desktop GIS inspection.

Still deferred:
- in-product interactive map and basemap/provider integration;
- browser-side layer controls, legends, candidate navigation/clustering, viewport loading and evidence detail views;
- ADMIN read-only API consumption by a map UI (the API work in SB-02 remains a distinct backend deliverable and must not be marked complete merely because CI artefacts exist);
- human adjudication workflow, reviewer permissions, disposition persistence, notes, evidence attachments and audit history;
- any canonical geography correction or ServiceZone change based on candidate evidence.

Do not start the UI by embedding the CI GeoJSON or loading all 811 reference features / 1,568 candidates into the browser without a bounded data contract. Resume only under a separately scoped task after roles, API contract, map provider, viewport strategy, evidence presentation and human-review lifecycle are agreed. The resumed work must retain the non-authoritative GRID3/source-evidence caveats and must not mutate canonical geography or ServiceZones as a side effect.

This pause does **not** block independent backend geography verification or operational-boundary work. It does mean that no team member should describe the Lagos residual as visually reviewed, human-adjudicated, administratively corrected or coverage-certified.
