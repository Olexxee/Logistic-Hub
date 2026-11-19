# SB-02D — Global Mangrove Watch screening

## Purpose

Screen the Lagos non-water WorldCover review candidates against the 2025 Global Mangrove Watch (GMW) mangrove extent. This is ecological context for manual review of the Lagos state-minus-LGA residual; it is not an administrative-boundary validation or a serviceability input.

## Source

- Dataset: Global Mangrove Watch: Timeseries of Mangrove Extent, version 4.1.12
- Epoch: 2025
- Publisher/source: Aberystwyth University and the GMW partner institutions
- Record: https://doi.org/10.5281/zenodo.21346457
- 2025 vector file: `gmw_v4112_2025_mng_ext_cntry_info_vec.gpkg.gz`
- Published compressed size: 189.5 MB
- Published MD5: `ad1dda154bd21ad14b3cdf6baf3143ed`
- Coordinate system: WGS 84 / EPSG:4326
- Nominal pixel spacing of the underlying GMW extent product: 30 m
- Dataset README: https://zenodo.org/records/21346457/files/README.txt?download=1

The GMW README describes annual 1985–2025 extent layers, vector GeoPackages with country information, and a global mangrove F1 score of 0.9276. The published accuracy is global and varies locally; it must not be represented as a Lagos-specific accuracy guarantee.

## Reproducible workflow

`scripts/screen-lagos-candidates-gmw.py`:

1. Downloads the exact 2025 vector archive from Zenodo.
2. Enforces compressed and expanded size limits, verifies the published MD5, and checks the GeoPackage SQLite header.
3. Downloads the exact-overlay evidence artifact produced by workflow run `44284921378` (PR #254), rather than relying on manually copied local files.
4. Selects Lagos candidates by the GRID3 state source code `LA`, validates CRS, and spatially filters the GMW polygons to the candidate extent.
5. Intersects candidate polygons with GMW mangrove geometry and reports candidate counts, whole-feature pixel counts for intersecting connected components (not only overlapped pixels), projected intersection area, source hashes, and input hashes.
6. Uploads the GeoJSON intersections and JSON report as a CI artifact.

The workflow is repeatable via GitHub Actions and runs on relevant pull requests. It does not write to Postgres, canonical State/LGA records, imported GRID3 boundary records, or operational ServiceZone records.

## Interpretation rules

- A candidate intersecting GMW is evidence of mapped mangrove extent in the 2025 product, not proof that the entire candidate is mangrove.
- `pixelCountInFeaturesWithAnyGmwIntersection` sums all WorldCover pixel centres in connected candidate features that have any GMW intersection; it is not a count of the pixels or area actually intersecting mangroves. Use the projected intersection-area metric for the geometric overlap.
- No GMW intersection does not prove dry land, development, reclamation, or an administrative omission.
- GMW is ecological evidence only. It is not an authoritative legal or administrative boundary dataset.
- The GMW global accuracy statistic is not a local confidence score for Lagos.
- GMW overlap must be reviewed alongside the exact residual geometry, WorldCover classes, historical imagery, tidal/wetland context, and authoritative Lagos administrative/hydrographic evidence.
- Candidate polygons remain review candidates; no automatic boundary correction or LGA assignment is permitted.
- `coverageCertified=false` remains mandatory.

## Safety boundary

This workflow is read-only with respect to all application data. It must not alter canonical geography, GRID3 dataset versions/features, service zones, or booking/serviceability decisions.
