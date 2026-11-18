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
