# Lagos residual review map — Sentinel-2 observation evidence

## What this map is

A GIS review layer for the Lagos non-water land-cover candidate features in the GRID3 state-minus-LGA residual. It attaches multi-date Sentinel-2 Scene Classification Layer (SCL) observation statistics to each candidate polygon.

Outputs:
- \`lagos-sentinel2-observation-evidence.geojson\` — candidate geometries and per-feature metrics, loadable in QGIS.
- \`lagos-sentinel2-observation-summary.json\` — source provenance, scene IDs, counts, and interpretation limits.

This is not an authoritative administrative map, legal boundary map, or land-cover classification product.

## Input scope

- Lagos only (\`stateSourceCode=LA\`); other states in the original exact-overlay artifact are filtered out.
- Residual and candidate GeoJSON from PR #254.
- Scene manifest from PR #260.
- 25 selected scenes from 90 filtered STAC results.
- 1,568 Lagos candidate features.

## Map fields

| Field | Meaning |
|---|---|
| \`candidateId\` | Stable input-order identifier (LA-0001, etc.). |
| \`worldCoverClass\` | Original ESA WorldCover candidate class. |
| \`sentinel2SceneCount\` | Number of selected scenes processed. |
| \`sentinel2GridPixelCount\` | Candidate pixels represented on the scene 10m analysis grid. |
| \`sentinel2ValidPixelObservations\` | Candidate pixel observations not rejected by the SCL mask. |
| \`sentinel2ValidObservationCoveragePct\` | Valid observations divided by candidate grid pixels × scene count. |
| \`sentinel2WaterSharePct\` | Share of valid SCL observations assigned to water (class 6). |
| \`sentinel2VegetationSharePct\` | Share assigned to vegetation (class 4). |
| \`sentinel2BareSoilSharePct\` | Share assigned to bare soil (class 5). |
| \`sentinel2DarkAreaSharePct\` | Share assigned to dark area (class 2); ambiguous, inspect separately. |
| \`sentinel2UnclassifiedSharePct\` | Share assigned to unclassified (class 7). |
| \`sentinel2SeasonalEvidence\` | Per-window valid observations and class shares. |
| \`sentinel2ClassPixelObservations\` | Raw SCL class counts, including masked classes. |
| \`sentinel2Interpretation\` | Always \`OBSERVATION_EVIDENCE_ONLY\`. |

Null percentages mean no usable samples for that denominator, not zero water or vegetation.

## SCL mask and sampling

The 20m SCL COG is nearest-neighbour resampled onto the corresponding Sentinel-2 10m red-band grid over the Lagos residual. Candidate polygons are rasterized on that grid.

Invalid observation classes:
- 0 no data
- 1 saturated or defective
- 3 cloud shadow
- 8 medium-probability cloud
- 9 high-probability cloud
- 10 thin cirrus
- 11 snow or ice

Retained observation classes:
- 2 dark area
- 4 vegetation
- 5 bare soil
- 6 water
- 7 unclassified

Class 2 is reported separately because dark surfaces are ambiguous. SCL is not ground truth. Scene-level cloud cover in the upstream manifest is only an acquisition filter; this map uses per-pixel SCL masks for usable-observation counts.

## QGIS review

1. Load the GeoJSON.
2. Use categorized symbology on \`worldCoverClass\` to retain original candidate context, or graduated symbology on \`sentinel2WaterSharePct\` / \`sentinel2ValidObservationCoveragePct\`.
3. Filter low valid-observation coverage before interpreting class shares.
4. Compare \`sentinel2SeasonalEvidence\` across wet and dry windows; persistent patterns are more informative than one scene.
5. Inspect original imagery and local context for priority clusters.

Do not style missing percentages as zero. Poor observation coverage is inconclusive.

## First generated result snapshot

The CI artifact from run \`44295795926\` processed the 25 selected scenes and emitted all 1,568 Lagos candidate features.

- 1,441 features (91.9%) received at least one raster-grid sample.
- 127 features (8.1%) received no raster-grid sample. These remain in the GeoJSON with a zero grid-pixel count and null percentages; they are not evidence of zero water or zero vegetation.
- Among the 1,441 sampled features, median valid-observation coverage was 56.0%; only 54 reached at least 70%, and 7 reached at least 80%.
- Median per-feature water share was 57.14%; median vegetation share was 0.96%; median bare-soil share was 30.77%.

These figures are a first-pass screening snapshot, not a verdict. In particular, the modest valid-observation coverage means that a high class share can be driven by a limited set of clear observations. Prioritize candidates with stronger coverage and consistent wet/dry evidence, and inspect the source scenes before manual adjudication.

## Spectral cross-check: NDVI

The companion output \`lagos-sentinel2-ndvi-evidence.geojson\` appends a cloud-masked Normalized Difference Vegetation Index (NDVI) summary to each candidate polygon.

\[
NDVI = \frac{B08-B04}{B08+B04}
\]

- B08 (near-infrared) and B04 (red) are 10m Level-2A surface-reflectance bands.
- The 20m SCL layer is nearest-neighbour resampled to the B04 grid. No-data, defective, cloud-shadow, cloud, cirrus and snow classes are excluded.
- NDVI is calculated per pixel observation and aggregated as an observation-weighted mean per feature and seasonal window.
- \`sentinel2NdviMean\`, \`sentinel2NdviObservationCount\`, and \`sentinel2NdviSeasonalMean\` are appended to candidate properties.
- A null NDVI mean means no usable red/NIR observations, not zero vegetation.

NDVI is an independent spectral indicator to compare with SCL vegetation share and the original WorldCover class. It is not a land-cover classifier. Water, wet soil, bare soil, built surfaces, mixed pixels, seasonal vegetation, shadows and low observation counts can affect the index. Do not apply a universal NDVI threshold to declare a candidate vegetated or non-vegetated.

Use NDVI as corroborating evidence only. Inspect RGB/source imagery and candidate geometry before human adjudication. Administrative identity and coverage certification remain outside this workflow.

## Limitations and safeguards

- SCL is 20m; resampling to 10m does not create 10m classification detail.
- WorldCover candidate polygons and Sentinel grid alignment/rasterization affect sample counts.
- Selection is limited to one lowest-scene-cloud acquisition per calendar month in each seasonal window.
- Seasonal windows are samples, not a complete time series.
- SCL classes cannot prove an administrative omission.
- The map does not infer LGA identity, amend canonical State/LGA records, or write ServiceZones.
- \`notConfirmedAdministrativeGap=true\`, \`administrativeBoundaryValidated=false\`, and \`coverageCertified=false\` remain explicit.

## Reproduction

Workflow \`.github/workflows/lagos-sentinel2-observation-map.yml\` downloads the pinned PR #254 and PR #260 artifacts, runs tests, reads public Digital Earth Africa COGs in AWS region \`af-south-1\`, and uploads \`lagos-sentinel2-observation-evidence-map\`.

Sources:
- [Digital Earth Africa Sentinel-2 L2A C1 specifications](https://docs.digitalearthafrica.org/en/latest/data_specs/Sentinel-2_Level-2A_specs.html)
- [Digital Earth Africa direct S3 access](https://docs.digitalearthafrica.org/en/latest/platform_tools/direct_access.html)
- [AWS Open Data Registry — Sentinel-2 L2A C1](https://registry.opendata.aws/deafrica-sentinel-2-c1/)

This map is an evidence aid only. It does not certify administrative coverage.


## Radar cross-check: Sentinel-1 RTC

The next complementary evidence source is Digital Earth Africa Sentinel-1 Radiometric Terrain Corrected (RTC) gamma-zero backscatter. The inventory workflow records scenes from collection `s1_rtc` across the same wet/dry review windows used for Sentinel-2.

The Sentinel-1 product provides:
- VV and VH linear backscatter measurements;
- a data mask where 0 is no-data, 1 is valid, and 2 is invalid/in or near radar shadow;
- nominal approximately 20m spatial resolution and a 6–12 day acquisition cadence;
- radiometric terrain correction to reduce variation caused by changing acquisition geometry.

The manifest selects at most one acquisition per calendar month, orbit state, and relative orbit, preferring the scene with the greatest AOI footprint coverage. Ascending and descending passes and distinct relative-orbit tracks remain separate because viewing geometry can change backscatter. The manifest records asset links and provenance; it does not download or classify radar pixels.

**Important interpretation limit:** low backscatter can be consistent with open water, but moisture, roughness, vegetation structure, urban geometry, incidence angle and speckle also affect VV/VH. Radar evidence must be interpreted as a time series and in combination with optical imagery and local reference data. Do not use a universal VV/VH threshold to classify candidate polygons.

Output:
- `sentinel1-scene-manifest.json` — selected scene IDs, dates, orbit tracks, AOI coverage and VV/VH/MASK asset references.

The radar inventory is metadata-only at this stage. Candidate-level radar metrics and any interpretation remain a separate implementation and review step.

Source specification: [Digital Earth Africa Sentinel-1 Normalised Radar Backscatter](https://docs.digitalearthafrica.org/en/latest/data_specs/Sentinel-1_specs.html). The product is distributed as `s1_rtc` in AWS region `af-south-1`, with VV/VH and a validity/shadow mask.

The Sentinel-1 inventory workflow is `.github/workflows/lagos-sentinel1-scene-inventory.yml`. It uses the same exact-overlay candidate and residual inputs as the Sentinel-2 workflow. No canonical geography or ServiceZone is modified, and `coverageCertified=false` remains mandatory.


### Candidate-level radar evidence

The Sentinel-1 raster stage is implemented by `scripts/build-lagos-sentinel1-radar-evidence.py` and runs through `.github/workflows/lagos-sentinel1-radar-evidence.yml`.

It processes the 58 selected RTC acquisitions (28 ascending, 30 descending) and samples the 1,568 Lagos candidate polygons. For each scene, the script:
- reads VV, VH and MASK Cloud-Optimized GeoTIFF assets directly from the public Digital Earth Africa S3 bucket using HTTPS range reads;
- verifies that VV, VH and MASK have identical CRS, affine transform, width and height;
- rasterizes candidate polygons on that scene's native EPSG:4326 grid with `all_touched=true`;
- accepts only MASK=1 pixels with finite, positive VV and VH values; MASK=0 (no-data) and MASK=2 (radar shadow) are excluded;
- converts linear gamma-zero backscatter to decibels with `10 × log10(linear power)`;
- calculates per-candidate, per-scene median VV dB, VH dB and VH−VV dB, then summarizes those scene-level medians by seasonal window and orbit direction.

The candidate observation-coverage denominator is accumulated separately on each scene grid. This avoids assuming every COG has an identical pixel origin or footprint. The output retains every candidate, including candidates with no valid radar observations; null statistics are not zero measurements.

Output files:
- `lagos-sentinel1-radar-evidence.geojson` — original candidate geometries and properties plus radar observation summaries.
- `lagos-sentinel1-radar-summary.json` — processed scene counts, candidate sampling counts, observation totals and explicit interpretation safeguards.

Key candidate properties:
- `sentinel1CandidatePixelSceneObservations` — sum of candidate rasterized pixels over successfully processed scenes.
- `sentinel1MeanGridPixelCountPerScene` — mean candidate grid-cell count per processed scene.
- `sentinel1ValidPixelObservations` and `sentinel1ValidObservationCoveragePct` — valid radar observations and their coverage of the per-scene candidate-pixel denominator.
- `sentinel1VvMedianDb`, `sentinel1VhMedianDb`, `sentinel1VhMinusVvMedianDb` — median of per-scene candidate medians, not a pooled pixel-weighted temporal mean.
- `sentinel1SeasonalEvidence` — season- and orbit-specific scene counts, valid observations, and median/p25/p75 of per-scene median backscatter values.
- `sentinel1Interpretation` — always `RADAR_OBSERVATION_EVIDENCE_ONLY`.

**Interpretation limits:** Digital Earth Africa publishes VV and VH as linear gamma-zero backscatter, not dB. Low backscatter may be consistent with smooth open water, but it is not unique to water. Moisture, surface roughness, vegetation structure, urban geometry, incidence angle, radar shadow and speckle all affect the signal. Ascending and descending observations are summarized separately because their viewing geometry differs. No threshold or automatic land-cover classification is applied.

The raster stage is expected to process all 58 selected scenes and retain all 1,568 candidates. CI asserts those invariants and fails if any scene is skipped or any candidate is dropped. This is still a screening dataset; manual imagery review and authoritative boundary evidence remain necessary. No canonical geography, administrative boundary, database record or ServiceZone is modified. `coverageCertified=false` remains mandatory.

Product specifications: [Digital Earth Africa Sentinel-1 RTC data specification](https://docs.digitalearthafrica.org/en/latest/data_specs/Sentinel-1_specs.html), including linear VV/VH measurements and mask semantics (0=no-data, 1=valid, 2=radar shadow).


## Polygon evidence assessment — candidate geometry and evidence compilation

The map presentation is intentionally deferred. The current polygon assessment compiles the already-generated evidence into one candidate-level GeoJSON and performs geometry QA without changing any source or canonical geometry.

Implementation:
- `scripts/assess_lagos_residual_candidates.py`
- `.github/workflows/lagos-residual-polygon-assessment.yml`
- Test suite: `scripts/test_assess_lagos_residual_candidates.py`

Pinned inputs:
- PR #254 exact-overlay candidate and residual GeoJSON.
- Global Mangrove Watch v4.1.12 candidate overlap output.
- Sentinel-2 SCL observation evidence and NDVI evidence.
- Sentinel-1 RTC VV/VH evidence.

The assessment joins Sentinel-2, NDVI and Sentinel-1 by stable `candidateId`, and validates Global Mangrove Watch positional references against the Lagos candidate sequence. It fails on missing/duplicate IDs, mismatched evidence candidate sets, duplicate or out-of-range mangrove indices, or missing residual input. SHA-256 hashes for all six source GeoJSON files are recorded in the summary.

### Geometry QA result

The pinned assessment processed all 1,568 Lagos non-water candidate polygons:
- 1,568 valid Polygon/MultiPolygon geometries; zero empty or invalid geometries.
- Zero positive-area overlaps between candidate polygons above the 0.01 m² numerical tolerance.
- Candidate area sum: 5,447,732.799 m²; candidate union area: 5,447,732.797 m².
- Candidate union represents approximately 2.60192% of the 209,373,600.086 m² Lagos state-minus-LGA residual.
- Candidate union outside the Lagos residual: 0.71 m², a small precision sliver retained in the report rather than silently repaired.

Area calculations use EPSG:32631; source and output geometries remain EPSG:4326. Candidate geometries are preserved exactly. No repair, dissolve, deletion, simplification or replacement is performed.

### Evidence coverage snapshot

| Evidence | Candidates with observations / overlap |
|---|---:|
| Sentinel-2 SCL | 1,441 of 1,568 |
| Sentinel-2 NDVI | 1,441 of 1,568 |
| Sentinel-1 RTC | 885 of 1,568 |
| Global Mangrove Watch overlap | 56 of 1,568 |

Additional descriptive results:
- Sentinel-2 valid-observation coverage among candidates with a reported value: median 56.0%, range 32.0–80.59%.
- Sentinel-2 water-share median: 57.14%.
- NDVI mean distribution across candidates with observations: median 0.1624, range -0.0705–0.4599.
- Global Mangrove Watch overlap area: 17,217.899 m² across 56 candidate features.
- WorldCover candidate classes: grassland 566; bare/sparse vegetation 351; built-up 286; cropland 229; tree cover 133; shrubland 3.

The Sentinel-1 result needs careful reading: 885 candidates received raster samples and valid radar observations; 683 did not receive grid samples. The reported 100% valid-pixel ratio among sampled pixels is not 100% geographic coverage of the 1,568 candidates or the full residual.

The GeoJSON includes a descriptive optical water-share signal for review only: high (at least 70%) 519; low (at most 30%) 430; mixed 492; insufficient optical evidence 127. These cutoffs are transparent triage labels, not a land-cover classification or a verdict about administrative geography. The underlying water, vegetation, bare-soil, dark-area, seasonal, NDVI, radar and mangrove evidence remains attached to each candidate.

### Review fields and safeguards

Each feature receives:
- `assessmentGeometryAreaSquareMeters` and `assessmentGeometryValid`;
- `assessmentEvidence.sentinel2`, `assessmentEvidence.ndvi`, `assessmentEvidence.sentinel1`, and `assessmentEvidence.globalMangroveWatch`;
- `assessmentReview.opticalWaterShareSignal` and explicit evidence-availability flags;
- `assessmentReview.disposition=PENDING_HUMAN_REVIEW`, with empty reviewer, timestamp and notes fields.

Null observations remain null and are never converted to zero. No human adjudication is represented as completed.

**Scope limitation:** the 1,568 features are the Lagos non-water WorldCover-derived candidate polygons, totaling about 5.448 km². They are not the complete 209.374 km² residual polygon. The full residual carries the existing 2021 WorldCover zonal statistics; candidate-level multi-sensor evidence is attached only to the 1,568 non-water candidate polygons. SCL, NDVI, radar backscatter and mangrove overlap are observation/ecological evidence, not authoritative administrative boundary evidence.

No canonical State/LGA geometry, administrative boundary record or ServiceZone is modified. `administrativeBoundaryValidated=false`, `coverageCertified=false`, and `notConfirmedAdministrativeGap=true` remain mandatory. The map interface and manual adjudication are deferred.


The assessment also emits `lagos-residual-polygon-assessment.geojson`, a separate one-feature GeoJSON that preserves the complete Lagos state-minus-LGA residual geometry and attaches the existing full-polygon ESA WorldCover zonal summary (2021 class counts, percentages, and pixel-centre inclusion rule), alongside aggregate candidate-coverage metrics. The existing WorldCover report records 97.3810% of Lagos residual pixel centres in permanent-water, herbaceous-wetland or mangrove classes; this remains a 2021 land-cover observation, not a legal or cadastral land mask. The full residual report is hash-checked against the exact residual geometry before use. This prevents the candidate-only multi-sensor layer from being mistaken for a complete assessment of the 209.374 km² residual.

The candidate layer and full residual layer are separate on purpose: the former contains 1,568 non-water review candidates with multi-sensor evidence; the latter is the unchanged full residual polygon with its existing WorldCover zonal statistics. Neither output is an administrative correction or land-cover verdict.

## Map work stop point — deferred implementation boundary

**Current decision (18 November 2026): stop after the evidence and GIS-review-data preparation stage. Do not continue building the in-application map in the current workstream.** PR #265 is merged; its assessment outputs and CI checks are the stopping artefacts for this phase.

### Completed before the stop

- Exact GRID3 state-minus-LGA overlay and residual diagnostics are available from the earlier SB-02D work.
- The Lagos residual's full geometry is preserved in a separate assessment output with its existing ESA WorldCover 2021 zonal summary.
- The 1,568 Lagos non-water WorldCover-derived candidate polygons have candidate-level Sentinel-2 SCL, NDVI, Sentinel-1 RTC and Global Mangrove Watch evidence compiled by stable candidate ID.
- Geometry QA and evidence provenance are recorded in the PR #265 assessment summary; the source geometries are not repaired or rewritten.
- GeoJSON outputs can be inspected manually in desktop GIS software such as QGIS. This is an analyst workflow, not an in-product map.

### Explicitly not implemented — do not treat as available

- No customer-facing or admin-facing interactive map page for this residual review.
- No browser map renderer, basemap configuration, map-provider key setup, or production map-tile integration for this review.
- No layer toggle/legend experience, candidate clustering/navigation, viewport loading, spatial filtering, or candidate detail panel.
- No in-app reviewer assignment, adjudication controls, disposition changes, reviewer notes, evidence attachments, or review audit trail.
- No automated determination that any candidate is a missing administrative polygon.
- No approved boundary corrections, canonical State/LGA updates, or ServiceZone updates from this assessment.

### Resume criteria

Reopen map implementation only when a separate task explicitly authorizes it and the following are agreed:

1. **Product scope and permissions:** decide whether this is a restricted admin diagnostic tool or a broader operational map. Define who can view evidence and who can submit/review adjudications.
2. **Data contract:** provide a documented, ADMIN-authorized, read-only API for versioned reference features and assessment evidence. The browser must not depend on CI artifact downloads, hard-coded GeoJSON, or unbounded retrieval of all detailed geometries.
3. **Map interaction:** define the basemap/provider, viewport-based loading, layer controls, legend, candidate selection, evidence summaries, and clear treatment of missing/null observations.
4. **Human review lifecycle:** define allowed dispositions, reviewer identity, timestamps, notes, supporting evidence, audit history, and who can approve any proposed correction. A visual map alone is not an adjudication workflow.
5. **Safety and acceptance:** test geometry rendering, large-data performance, access control, evidence provenance, and the invariant that viewing/reviewing reference data cannot mutate canonical geography or operational ServiceZones.

### Non-negotiable safeguards on resumption

- GRID3 remains an operational reference source, not a gazetted legal boundary authority.
- Satellite and land-cover layers remain supporting observations, not proof of administrative identity or omission.
- Keep `administrativeBoundaryValidated=false`, `coverageCertified=false`, and `notConfirmedAdministrativeGap=true` until a separately defined and reviewed certification process supports changing them.
- Preserve original source geometry. Any proposed correction must be a separately versioned, human-approved change with provenance; never silently repair or replace canonical geometry from this review.

**Handoff:** the next geography work may proceed independently of this map UI. The deferred map is not a blocker for other backend geography or operational-boundary tasks, but those tasks must not assume this review has certified Lagos coverage.
