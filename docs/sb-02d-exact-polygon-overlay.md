# SB-02D — Fixed-precision state/LGA polygon overlay diagnostic

**Status:** Implemented in PR; live GRID3 CI execution is the acceptance gate.  
**Purpose:** Replace coarse point sampling as the only coverage evidence with explicit state-minus-LGA residual geometries, while preserving the distinction between geometric residuals and actual land gaps.

## Method

The script `scripts/diagnose-nigeria-lga-exact-overlay.py` reads downloaded GRID3 State and LGA GeoJSON files. It does not read or write the production database.

For each of the 37 parent-state source codes:

1. Validate source Polygon/MultiPolygon geometries. Invalid source geometry fails closed; the script does not call `make_valid`, simplify, snap source coordinates, or repair anything.
2. Densify source segments in EPSG:4326 to a maximum 0.005-degree segment length, then project the state and assigned LGAs into the local UTM zone derived from the parent-state centroid (EPSG:326xx north, EPSG:327xx south). Densification is necessary because projecting only sparse segment endpoints makes long geographic edges become straight projected chords and can create artificial residual slivers.
3. Apply a fixed precision grid of **0.01 metres** using Shapely/GEOS precision-aware operations.
4. Compute the union of all assigned LGA geometries.
5. Compute `state polygon − LGA union` (unclassified residual geometry).
6. Compute `LGA union − state polygon` (assigned LGA geometry outside its parent state).
7. Compare the sum of individual LGA areas with the union area to quantify positive-area LGA overlap. Shared edges have zero area and are not overlap.
8. Emit a JSON report and a GeoJSON FeatureCollection of residual components. CI retains both as a 14-day artifact.

Pinned geometry runtime: Python 3.12, Shapely 2.1.2 (GEOS overlay), pyproj 3.7.1. The fixed-precision overlay is exact only relative to the selected local projected CRS and 1 cm precision grid; it is not a survey-grade or legal-boundary statement.

## Critical interpretation rule

A state-minus-LGA residual is **not automatically a missing LGA**. It can contain:

- permanent water, lagoons, creeks and other water bodies;
- coastal and tidal areas;
- islands or enclaves represented differently by the state and LGA source layers;
- source-layer vintage, generalization or precision differences;
- actual uncovered land, if any.

ESA WorldCover is useful as independent land-cover context, but it is not an authoritative administrative land mask. Its 2021 classification cannot turn every residual into a certified land gap. A residual must be independently reviewed before any classification or source correction.

Therefore:
- `coverageCertified` remains `false`;
- `landGapClassification` remains `false`;
- residual areas and component counts are diagnostics, not a pass/fail measure of administrative coverage;
- the script does not modify GRID3 source files, canonical Country/State/LGA records, or operational ServiceZones.

## Run locally

Download a fresh GRID3 snapshot using the existing downloader, then run:

~~~bash
npm run db:download:nigeria-boundaries
python -m pip install shapely==2.1.2 pyproj==3.7.1
python scripts/diagnose-nigeria-lga-exact-overlay.py \\
  --states data/reference/nigeria/grid3-nigeria-states.geojson \\
  --lgas data/reference/nigeria/grid3-nigeria-lgas.geojson \\
  --json-output nigeria-lga-exact-overlay-report.json \\
  --geojson-output nigeria-lga-residual-geometries.geojson
~~~

The GeoJSON output can be opened in QGIS or another GIS viewer and overlaid with original GRID3 layers and independent land-cover data. Inspect projection/precision metadata and source version before comparing results.

## Automated coverage

The `exact-state-minus-lga-overlay` GitHub Actions job:

- downloads the current GRID3 snapshot without a database connection;
- runs synthetic tests for complete coverage with shared LGA edges, a positive-area residual, and invalid source geometry failing closed;
- runs all 37 state / 774 LGA overlays;
- uploads the JSON report and residual GeoJSON as a short-lived CI artifact.

A passing job means the overlay completed under the declared precision model. It does **not** mean residuals are legitimate administrative gaps, that no land gaps exist, or that the GRID3 boundaries are legally authoritative.

## Next review gate

Review residual geometries by state in a GIS viewer. For Lagos, compare the seven prior WorldCover permanent-water centre pixels with the full residual geometry, not just the centre pixels. Only after this spatial review should we decide whether a separate land-mask analysis or source-layer reconciliation is justified. Do not edit canonical geography or operational service zones as part of this review.


## First live GRID3 overlay result — 18 November 2026

The live-source CI run completed the overlay for all 37 state features and 774 LGA features using the source snapshot downloaded during that run. It produced a JSON report and residual GeoJSON artifact. The report outcome was `OVERLAY_COMPLETED`.

| Measure | Result |
|---|---:|
| States processed | 37 |
| LGAs processed | 774 |
| States with state-minus-LGA residual | 4 |
| Residual geometry components | 5 |
| States with LGA geometry outside parent | 0 |
| States with positive-area LGA overlap | 0 |
| LGA overlap area detected | 0 m² |

Residuals reported under the 1 cm fixed-precision model:

| State | Residual area | Components |
|---|---:|---:|
| Bayelsa | 2,428.087 m² | 2 |
| Delta | 3,572.626 m² | 1 |
| Lagos | 209,373,600.086 m² (209.374 km²) | 1 |
| Ogun | 2,249.340 m² | 1 |
| **Total** | **209,381,850.139 m² (209.382 km²)** | **5** |

These are computed state-minus-LGA residuals, not confirmed missing land. In particular, the Lagos residual is a large polygon and must not be treated as an LGA defect solely because of its area.

All seven earlier Lagos sampled candidate coordinates fall inside the computed Lagos residual geometry. The independent ESA WorldCover 2021 v200 screen classified every candidate centre pixel as permanent water (class 80); all seven 50 m and 250 m neighbourhood windows were also 100% class 80. At the 1 km window, some locations include built-up/other land-cover classes (for example candidate 4 had 72.63% water/wetland/mangrove, candidate 7 had 97.42%). This makes water a strong explanation for those sampled points, but it does not classify the entire 209.374 km² residual. A point-buffer screen is not a full-polygon zonal analysis.

**Interpretation:** the run found no positive-area LGA overlaps and no LGA geometry extending outside its declared parent state. Four states have residuals, overwhelmingly dominated by the Lagos polygon. The next evidence step is to compare the complete residual polygons against an independent, documented land/water mask and inspect them in GIS. Do not convert residuals to canonical LGA records, alter GRID3 source geometry, or use the output to certify legal or operational coverage.

The exact-overlay job and all other jobs in the Nigeria boundary workflow passed on the corrected PR #252 head SHA `f9a392f33aa7caf668b2af56d1431137a6081624`. The artifact `nigeria-lga-exact-overlay-evidence` was retained by GitHub Actions until 2 December 2026.


## Full-polygon WorldCover zonal analysis

The follow-on script `scripts/analyze-nigeria-lga-residual-worldcover.py` performs zonal statistics over every residual polygon in the exact-overlay GeoJSON. It is not limited to the seven Lagos sample points.

For each residual feature it:

1. derives the required 3° × 3° ESA WorldCover tile names from the residual's WGS84 bounds;
2. reads the corresponding v200 2021 10 m Cloud-Optimized GeoTIFF tiles directly from the ESA WorldCover S3 distribution;
3. counts each raster pixel whose **centre** falls inside the full residual polygon (`all_touched=false`);
4. reports per-state class counts, class percentages, water/wetland/mangrove percentage, tile-level counts and aggregate totals;
5. hashes the exact residual GeoJSON input and includes that SHA-256 in the report.

The analysis uses rasterio 1.4.3. Pixel classes are reported as counts and percentages, not square metres: ground area of geographic raster pixels varies with latitude. The script includes no-data pixels in the denominator and reports them as class 0, so the percentage accounting is explicit.

Run after generating the exact residual GeoJSON:

~~~bash
python -m pip install rasterio==1.4.3
python scripts/analyze-nigeria-lga-residual-worldcover.py \
  --residuals nigeria-lga-residual-geometries.geojson \
  --output nigeria-lga-residual-worldcover-report.json
~~~

The Nigeria boundary CI now runs synthetic zonal tests and the full residual analysis after the exact overlay. The JSON report is uploaded alongside the overlay report and residual GeoJSON as a 14-day artifact.

**Interpretation remains limited:** this is a complete-polygon zonal summary of a 2021 land-cover product, not a current cadastral land mask. Water/wetland classes do not prove that an area is legally outside an LGA; built-up, cropland, vegetation or bare classes do not prove a missing administrative LGA. Mixed pixels, tidal boundaries, narrow shorelines, reclaimed land and classification errors remain possible. `coverageCertified` stays `false`; no source or operational geometry is changed.


### Non-water-class review layer

The zonal script also writes an optional GeoJSON review layer using `--review-geojson-output`. It polygonizes connected 4-neighbour clusters of WorldCover classes other than permanent water, herbaceous wetland, mangroves and no-data, then clips each pixel-cluster footprint to its source residual polygon.

Each feature carries the state source code, WorldCover class, pixel count and the explicit interpretation `NON_WATER_LAND_COVER_REVIEW_CANDIDATE`. This layer is intended for QGIS visual review alongside the residual polygons and original GRID3 state/LGA layers. It is not a set of proposed LGA boundaries and must not be imported into canonical geography.

The CI artifact now includes:
- the exact-overlay JSON report;
- the state-minus-LGA residual GeoJSON;
- the full-polygon WorldCover zonal report;
- the non-water-class review-candidate GeoJSON.

A candidate cluster is only a place to inspect against newer imagery, authoritative hydrography, and suitable administrative references. The WorldCover 2021 class alone cannot establish whether it is land, reclaimed land, tidal land, a classification artefact, or a true administrative omission.


## Full-polygon WorldCover results — 18 November 2026

The live CI run performed pixel-centre zonal statistics over all four residual polygons using ESA WorldCover 10 m 2021 v200. The residual input was SHA-256 `6a897a4c767b469733449b0cbe5e87a2ac34b8d46792719871cb5885ce0ed4ad`.

| Measure | Result |
|---|---:|
| Residual polygons analyzed | 4 |
| WorldCover pixel centres inside residuals | 2,466,791 |
| Permanent water | 2,219,420 (89.9720%) |
| Herbaceous wetland | 36,788 (1.4913%) |
| Mangroves | 145,937 (5.9161%) |
| **Water + wetland + mangroves** | **97.3793%** |
| Other classified land-cover classes | 64,646 (2.6207%) |
| Connected non-water review candidates | 1,596 |

Per-state results:

| State | Residual area from overlay | Pixel centres | Water / wetland / mangroves | Other classes |
|---|---:|---:|---:|---:|
| Bayelsa | 2,428.087 m² | 27 | 37.0370% | 62.9630% |
| Delta | 3,572.626 m² | 43 | 100.0000% | 0.0000% |
| Lagos | 209.374 km² | 2,466,695 | 97.3810% | 2.6190% |
| Ogun | 2,249.340 m² | 26 | 0.0000% | 100.0000% |

The Bayelsa and Ogun residuals are extremely small (27 and 26 pixel centres respectively). Their percentages are therefore not stable evidence of broad land/water coverage. Delta's 43 sampled pixel centres were all classed as permanent water. The meaningful large-area result is Lagos: 2,402,092 of 2,466,695 pixel centres (97.3810%) fall in permanent water, wetland or mangrove classes; 64,603 pixel centres (2.6190%) fall in other classes.

Aggregate non-water class counts:

| WorldCover class | Pixel count | Share of all residual pixels |
|---|---:|---:|
| Tree cover | 4,756 | 0.1928% |
| Shrubland | 12 | 0.0005% |
| Grassland | 26,373 | 1.0691% |
| Cropland | 2,654 | 0.1076% |
| Built-up | 10,926 | 0.4429% |
| Bare / sparse vegetation | 19,925 | 0.8077% |

The CI run also generated **1,596 connected non-water-class review geometries** containing **64,646 pixel centres**. Each feature is clipped to its source residual polygon and tagged `NON_WATER_LAND_COVER_REVIEW_CANDIDATE`; it is not a proposed LGA boundary. The layer exists to help a reviewer locate candidate patches in QGIS alongside the residual and GRID3 source layers.

**Interpretation:** the large Lagos residual is predominantly water, wetland and mangrove under the 2021 WorldCover classification. There remain 64,603 non-water-class pixel centres within the Lagos residual that require spatial review. They may represent land, built-up/reclaimed areas, bare/sparse surfaces, tidal/mixed pixels, or classification error. The small Bayelsa and Ogun residuals are too small for strong percentage-based conclusions.

Do not convert these candidates into LGAs or operational service zones. A separate authoritative hydrography / land reference and current high-resolution imagery review is still required. WorldCover is 2021 land-cover context, not a legal administrative land mask. `coverageCertified` remains `false`.

The successful GitHub Actions run is [Nigeria boundary hierarchy verification #24](https://github.com/Olexxee/Logistic-Hub/actions/runs/44284921378). Its artifact `nigeria-lga-exact-overlay-evidence` contains the overlay report, residual GeoJSON, zonal report and non-water review GeoJSON. The artifact is retained until **2 December 2026**.


Candidate layer inspection of the uploaded CI artifact confirmed **1,596 valid polygon features** (no invalid geometries):

| State | Candidate components | Candidate pixel centres |
|---|---:|---:|
| Bayelsa | 12 | 17 |
| Delta | 0 | 0 |
| Lagos | 1,568 | 64,603 |
| Ogun | 16 | 26 |

The Bayelsa and Ogun component totals correspond to very small residual slivers and should not be overinterpreted. The Lagos candidate layer is the substantive manual-review workload: 1,568 disconnected non-water-class patches. The largest single connected component contains 8,185 pixel centres. Candidate component count is a raster connectivity result (4-neighbour connectivity), not a count of separate land parcels or administrative units.
