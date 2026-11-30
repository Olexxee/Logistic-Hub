# Nigeria GRID3–OCHA LGA spatial overlay audit

**Run date:** 2026-11-30  
**Status:** Diagnostic only — pending human review  
**Workflow run:** https://github.com/Olexxee/Logistic-Hub/actions/runs/46378931739  
**Machine-readable report:** https://github.com/Olexxee/Logistic-Hub/actions/runs/46378931739/artifacts/15358665129

## Scope and provenance

The audit compared all 774 GRID3 LGA polygons with all 774 OCHA COD-AB LGA polygons. Candidate intersections were limited to features whose normalized parent-State names agree. Geometries were projected from EPSG:4326 to the equal-area analysis plane used by the existing geography overlay code; intersections and areas were calculated with `polygon-clipping`.

The audit verified the actual GeoJSON file bytes against each committed manifest before calculating overlays:

| Source | LGA GeoJSON SHA-256 |
|---|---|
| GRID3 | `e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9` |
| OCHA COD-AB | `f7f7150dca85ac2011d8cf290f16fa3250caf04a99af8dfc9ce20a22dea7aa3c` |

The OCHA manifest still records `historicalAcquisitionManifestPresent: false`. This audit pins the committed repository snapshot; it does not recreate the missing historical acquisition evidence.

## Results

| Measure | Result |
|---|---:|
| GRID3 LGA features | 774 |
| OCHA LGA features | 774 |
| Same-parent bounding-box candidate pairs | 4,672 |
| Positive-area polygon intersections | 3,746 |
| Unique normalized parent-State + LGA-name pairs | 703 |
| GRID3 features with a highest-overlap candidate | 774 |
| OCHA features with a highest-overlap candidate | 774 |
| Reciprocal highest-overlap, different-name leads | 73 |
| Unmatched by exact normalized parent-scoped name, each source | 71 |

For the 703 exact normalized name pairs, IoU ranged from **0.0156 to 0.9980**, with median **0.7952**. Only **93** pairs reached IoU 0.90; **610** were below 0.90, **37** were below 0.50, and **6** were below 0.25.

Osun is a priority for investigation: its 24 exact normalized name pairs had median IoU **0.589**, and all 24 were below 0.90. Oyo had 31 exact pairs, median IoU **0.684**, with 29 below 0.90.

The reciprocal different-name leads had median IoU **0.7917**, ranging from **0.2909 to 0.9934**. One crosswise two-feature pairing stands out in Abia: GRID3 Isiala-Ngwa South overlaps OCHA Isiala-Ngwa North at IoU 0.741, while GRID3 Isiala-Ngwa North overlaps OCHA Isiala-Ngwa South at IoU 0.744. The same-name pairings are much weaker (IoU 0.020 and 0.069). This is a strong label-inversion lead, but still not an identity decision. The other reciprocal leads also remain research-only.

## Interpretation and limitations

1. Exact normalized name agreement is not sufficient evidence of geometry equivalence.
2. High overlap is not proof of administrative identity; low overlap is not, by itself, proof that either source is wrong.
3. The observed differences may reflect source lineage, vintage, geometry generalization, feature definitions, topology, or actual boundary changes. This audit does not distinguish those causes.
4. The report is a polygon-overlay comparison, not a legal/gazetted boundary determination or service-zone containment validation.
5. The audit does not approve crosswalk mappings, modify canonical geography, change adjudication decisions, or write to production.

**Next gate:** independently review source lineage and the priority low-IoU / reciprocal different-name cases. Only after evidence-backed adjudication should the crosswalk materializer be reconciled to this new source snapshot. Do not change its older pinned OCHA hashes to force compatibility.
