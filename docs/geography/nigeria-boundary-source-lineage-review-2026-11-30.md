# Nigeria boundary source-lineage follow-up

**Review date:** 2026-11-30  
**Status:** Research note only — no identity adjudication

## 1. Why this follow-up exists

The GRID3–OCHA LGA overlay produced unusually low same-name IoU values across Osun and a reciprocal cross-label overlap in Abia. The first report described a possible source-vintage difference, but the dates needed to be separated into dataset release, source-layer validity, data edit, metadata edit, and review dates. These are not interchangeable.

## 2. Source metadata verified from committed manifests

### GRID3

The committed GRID3 manifest pins the LGA FeatureServer layer and reports:

- Dataset attribution: eHealth Africa and Proxy Logics, 2020.
- LGA layer: `grid3_nga_boundary_vacclgas`.
- `dataLastEditDate`: 1714501454609 ms = **2024-04-30 18:24:14 UTC**.
- `lastEditDate`: 1756989718782 ms = **2025-09-04 12:41:58 UTC**.
- `schemaLastEditDate`: same 2025-09-04 timestamp.
- Retrieved GeoJSON snapshot: 2026-11-18, SHA-256 `e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9`.

GRID3's own Nigeria catalogue dates its operational LGA dataset to **December 2020**. The live ArcGIS layer description says the dataset was released in **March 2021**. The committed service metadata's separate 2024 data-edit timestamp is evidence that the layer's data was edited after initial release, but it does not describe which features changed or whether those edits were geometry corrections, attribute changes, or other data edits. The 2025 last-edit timestamp is not proof of a 2025 geometry update because the schema edit timestamp is identical.

Sources:
- https://grid3.org/geospatial-data-nigeria
- https://services3.arcgis.com/BU6Aadhn6tbBEdyk/ArcGIS/rest/services/NGA_LGA_Boundaries_2/FeatureServer
- https://services3.arcgis.com/BU6Aadhn6tbBEdyk/ArcGIS/rest/services/NGA_LGA_Boundaries_2/FeatureServer/0

### OCHA COD-AB

The committed OCHA manifest pins COD-AB version 01 and records:

- `sourceLayerVersion`: **2019-04-17**.
- `sourceBoundaryValidityDate`: **2019-04-17**.
- `sourceReviewDate`: **2025-10-30**.
- Retrieved repository GeoJSON snapshot: SHA-256 `f7f7150dca85ac2011d8cf290f16fa3250caf04a99af8dfc9ce20a22dea7aa3c`.
- The historical acquisition manifest is absent. Two independent full captures and repeated service metadata/object-ID inventories remain explicitly unverifiable.

The 2025 review date must not be interpreted as a geometry refresh. A third-party dataset catalogue reproduces source metadata stating that the boundaries were created/last edited on 1 October 1996, valid for humanitarian use from 17 April 2019, and reviewed for accuracy/completeness on 30 October 2025. That 1996 source-history detail is not independently established by the committed acquisition evidence in this repository; it should be treated as a lead to verify with OCHA/OSGOF, not as a proven history of the exact service snapshot used here.

Sources:
- https://data.humdata.org/dataset/cod-ab-nga
- https://findgis.com/datasets/ocha/nigeria-subnational-administrative-boundaries-cod-ab

## 3. What this means for the geometry divergence

It is now supportable to say:

1. GRID3's initial operational LGA dataset dates to 2020/2021, and the exact committed service metadata reports a data edit on 2024-04-30.
2. The OCHA snapshot is pinned to a COD-AB layer version/validity date of 2019-04-17; its 2025 review date is not evidence of geometry updates.
3. The sources therefore have different documented temporal metadata, but the metadata does not identify the features changed in 2024 or explain the observed geometry differences.
4. The overlay alone cannot establish whether the cause is source lineage, generalized geometry, different feature definitions, source error, boundary change, or an issue in one of the source extracts.

Do not describe GRID3 as simply a “2024 dataset” or OCHA as “updated in 2025.” Those statements conflate data-edit, validity, and review timestamps.

## 4. Osun: exact-name pairs and directional coverage

All 24 Osun exact normalized parent/name pairs had IoU below 0.90; median IoU was 0.589. Selected pairs show materially different patterns:

| LGA | IoU | GRID3 area covered by OCHA | OCHA area covered by GRID3 |
|---|---:|---:|---:|
| Irepodun | 0.2140 | 24.7% | 61.5% |
| Boripe | 0.3669 | 74.9% | 41.8% |
| Ede North | 0.3714 | 55.4% | 53.0% |
| Ilesha West | 0.4245 | 42.5% | 100.0% |
| Olorunda | 0.4232 | 51.6% | 70.3% |
| Ife North | 0.4425 | 94.4% | 45.4% |
| Osogbo | 0.5286 | 57.2% | 87.4% |
| Ife Central | 0.6551 | 70.2% | 90.8% |
| Irewole | 0.8093 | 85.8% | 93.5% |
| Oriade | 0.8836 | 96.7% | 91.1% |

The directional coverage values show that this is not one uniform pattern of one dataset simply being a smaller generalized copy of the other. For example, OCHA nearly fully covers GRID3 Ilesha West while covering less than half of GRID3 Ife North; the reverse direction is also very different across LGAs. This is a reason to inspect neighbouring polygons and source construction, not to infer which boundary is correct.

The values are copied from the 774×774 overlay artifact generated from the exact pinned source files. They are screening measurements only.

## 5. Abia: Isiala-Ngwa North/South label-inversion lead

The exact-name and reciprocal highest-overlap rows are:

| GRID3 feature | OCHA feature | IoU | Intersection area |
|---|---|---:|---:|
| Isiala-Ngwa South (1007) | Isiala-Ngwa South (NG001007) | 0.0199 | 10.38 km² |
| Isiala-Ngwa North (1006) | Isiala-Ngwa North (NG001006) | 0.0691 | 36.31 km² |
| Isiala-Ngwa South (1007) | Isiala-Ngwa North (NG001006) | 0.7411 | 228.74 km² |
| Isiala-Ngwa North (1006) | Isiala-Ngwa South (NG001007) | 0.7436 | 236.95 km² |

The reciprocal cross-label overlaps are strong enough to prioritize a source-label/feature-ID investigation. They are not sufficient to approve a swapped crosswalk. Required evidence includes source-side feature identifiers and P-code history, original source attribution/production notes, and a third independent source with verifiable acquisition provenance. OSGOF reference data in the repository is not yet proven independent or historically complete and must not be treated as authoritative corroboration.

## 6. Required next evidence

1. Obtain OCHA/OSGOF confirmation of the 2019 COD-AB source lineage and whether any geometry corrections were applied during the 2025 review.
2. Obtain GRID3 release notes or change history for the 2024-04-30 data edit, specifically whether Osun and Abia LGA geometries or labels changed.
3. Retrieve authoritative source-side records for the Isiala-Ngwa North/South codes and geometry labels; preserve raw response metadata, service item IDs, timestamps, and hashes.
4. Run a neighbour-aware partition audit for Osun to determine whether apparent area loss/gain is redistributed across adjacent LGAs or represents gaps/overlaps between source polygons.
5. Only then produce evidence-backed adjudication decisions. Keep all mappings pending until reviewers approve them.

## 7. Safety and decision boundary

This note is research only. It does not approve identity mappings, change canonical geography, create an adjudication register, attest a dataset, activate Delyx or Emerson, alter service-zone geometry, or write to production. No production database or Render action was performed.


## 8. Osun source-partition versus cross-source allocation audit

A subsequent exact-within-precision GRID3 state-minus-LGA overlay processed all 37 states and 774 LGAs using a 0.01 m precision grid in each state's UTM zone. For Osun, the GRID3 LGA union has no detected positive-area interior overlaps, no area outside the parent state, and no state-minus-LGA residual at the stated precision. This establishes internal partition consistency for the pinned GRID3 Osun state/LGA snapshot only; it does not establish that GRID3 matches OCHA or that either source is authoritative.

A dedicated neighbour-aware comparison completed successfully in workflow run 46384130722. It processes all 30 Osun LGAs per source, checks each source's own LGA union against its own parent-state polygon, measures within-source positive-area overlap, compares the parent-state polygons, and calculates the area each GRID3 LGA intersects with every OCHA LGA (and vice versa). Same-name and differently named overlap are reported separately.

Both sources have zero source-internal LGA overlap pairs, zero state-minus-LGA residual, and zero LGA area outside their own Osun state polygon. Their parent-state polygon IoU is 0.985326. Median same-name LGA coverage is 80.60% GRID3-to-OCHA and 81.26% OCHA-to-GRID3. Priority cross-name allocation leads include GRID3 Irepodun overlapping OCHA Orolu (38.95%) and Olorunda (26.17%), GRID3 Ilesha West overlapping OCHA Atakumosa West (26.78%), and OCHA Ife North overlapping GRID3 Ife South (37.04%). These remain research leads only.

The detailed results are in [the Osun neighbour-aware audit report](nigeria-osun-neighbour-partition-audit-2026-11-30.md). No mapping, canonical geography, attestation, or service zone is changed.
