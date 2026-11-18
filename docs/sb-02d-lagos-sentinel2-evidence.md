# SB-02D — Lagos multi-date Sentinel-2 evidence acquisition

## Purpose

Create a reproducible inventory of Sentinel-2 Level-2A scenes intersecting the Lagos state-minus-LGA residual. This stage discovers candidate acquisitions and records source metadata; it does not download imagery pixels, classify land cover, infer legal boundaries, or certify coverage.

## Data source

- Provider: Digital Earth Africa
- Catalog: https://explorer.digitalearth.africa/stac/
- Collection: `s2_l2a_c1` (Sentinel-2 Level-2A Surface Reflectance Collection 1)
- Access: public STAC metadata and publicly accessible AWS data
- Data reference: https://docs.digitalearthafrica.org/en/latest/data_specs/Sentinel-2_Level-2A_specs.html
- AWS open-data registry: https://registry.opendata.aws/deafrica-sentinel-2-c1/

Sentinel-2 Level-2A provides atmospherically corrected surface reflectance and scene classification. Native band resolutions vary (10 m, 20 m and 60 m). The constellation's nominal revisit is approximately five days, but cloud cover and scene availability reduce usable observations. See the Copernicus product specification and Earth Engine's harmonized Sentinel-2 catalogue for product and temporal context:
- https://sentinels.copernicus.eu/documents/d/sentinel/sentinel-2-products-specification-document-15_1
- https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED

## Scene-selection protocol

`scripts/build-lagos-sentinel2-scene-manifest.py` queries seven fixed seasonal windows:
- Dry: Nov 2023–Feb 2024, Nov 2024–Feb 2025, Nov 2025–Feb 2026.
- Wet: Jun–Sep 2023, 2024, 2025 and 2026.

For each window it:
1. Filters both GeoJSON inputs to `stateSourceCode=LA`, then queries STAC by the Lagos residual bounding box and date range.
2. Retains scene footprints intersecting the residual geometry.
3. Retains scenes whose scene-level `eo:cloud_cover` metadata is at most 80%.
4. Selects at most one scene per calendar month: the lowest scene-level cloud percentage, with deterministic date/ID tie-breaks.
5. Records scene ID, acquisition time, cloud percentage, platform, MGRS tile where available, processing baseline, AOI footprint coverage, and asset URLs/roles.
6. Records SHA-256 hashes and feature counts for the residual and WorldCover candidate input GeoJSON files.

The 80% threshold is an inventory filter, not a declaration of image usability. Scene-level cloud cover is not a local cloud estimate over Lagos. The manifest is an acquisition shortlist; imagery-level cloud/shadow masking and pixel coverage checks are required before interpretation.

## Review windows and rationale

The repeated wet/dry seasonal windows are intended to expose persistent land versus seasonally inundated or tidal patterns. A single scene or single annual composite is insufficient for coastal Lagos. The current windows provide four wet-season and three dry-season periods; the next implementation step must inspect the selected assets, apply Scene Classification Layer cloud/shadow masks, and quantify valid-observation coverage per candidate feature.

## Reproducibility and safety

- CI downloads the exact residual/candidate GeoJSON evidence artifact from PR #254 run `44284921378`.
- The scene manifest is uploaded as a workflow artifact.
- No Sentinel raster pixels are downloaded in this inventory stage.
- No Postgres, canonical State/LGA, imported GRID3, or ServiceZone records are modified.
- No candidate is automatically classified or assigned to an LGA.
- `coverageCertified=false` remains mandatory.

## Exit criteria for this inventory stage

- STAC query succeeds for all seven windows.
- The manifest records each selected scene and all input/source provenance.
- Tests prove deterministic monthly selection, cloud filtering, AOI intersection and asset provenance.
- A subsequent raster-analysis stage must verify actual per-pixel cloud/shadow masking, local observation coverage, and seasonal class stability before manual adjudication.
