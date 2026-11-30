# Osun GRID3–OCHA neighbour-aware partition audit

**Review date:** 2026-11-30  
**Status:** Diagnostic only — no identity adjudication or crosswalk approval  
**Workflow run:** https://github.com/Olexxee/Logistic-Hub/actions/runs/46384130722

## 1. Executive findings

The audit compares all **30 Osun LGAs** in the pinned GRID3 and OCHA COD-AB snapshots. It separates each source's internal partition integrity from cross-source LGA allocation.

1. Both sources form internally complete, non-overlapping partitions of their own Osun state polygons: zero positive-area LGA overlap pairs, zero state-minus-LGA residual, and zero LGA area outside the source's own state polygon.
2. The two Osun state polygons are similar but not identical: intersection-over-union (IoU) is **0.985326**. GRID3 state area is **8,598.879 km²**; OCHA is **8,654.749 km²**; their intersection is **8,563.049 km²**.
3. Despite the high state-level IoU, LGA-level same-name coverage is materially lower. Median same-name coverage is **80.60% GRID3 → OCHA** and **81.26% OCHA → GRID3**.
4. Two LGAs in each direction have less than 50% same-name coverage. Thirteen GRID3 features and eleven OCHA features have less than 75% same-name coverage.
5. Thirteen GRID3 features and ten OCHA features have more than 25% area intersecting differently named polygons in the other source. Cross-source intersections below 0.1 km² are excluded from the reported allocation rows to suppress insignificant slivers.

The evidence points to cross-source differences in how area is allocated among LGA polygons inside broadly similar state extents. It does **not** identify which source is correct or establish legal boundary validity.

## 2. Source-internal partition results

| Measure | GRID3 | OCHA |
|---|---:|---:|
| Osun LGA features | 30 | 30 |
| Parent-state area | 8,598.879 km² | 8,654.749 km² |
| Sum of LGA areas before union | 8,598.879 km² | 8,654.749 km² |
| LGA union area | 8,598.879 km² | 8,654.749 km² |
| State minus LGA union | 0 km² | 0 km² |
| LGA union outside parent state | 0 km² | 0 km² |
| Positive-area LGA overlap pairs | 0 | 0 |

This confirms internal partition consistency for the pinned source files and this analysis method. It does not validate the external source lineage or prove that the source polygons are legally authoritative.

## 3. Cross-source parent-state comparison

| Measure | Result |
|---|---:|
| GRID3 Osun area covered by OCHA | 99.58% |
| OCHA Osun area covered by GRID3 | 98.94% |
| State polygon intersection area | 8,563.049 km² |
| State polygon IoU | 0.985326 |
| OCHA minus GRID3 area | +55.870 km² |

The state extents therefore differ relatively little compared with the more pronounced LGA-level allocation differences.

## 4. Cross-source same-name coverage

Coverage is directional: the percentage of one source's LGA area intersected by the normalized same-name LGA in the other source. The comparison normalizes case, whitespace and hyphen separators, and explicitly treats Aiyedade/Ayedade, Aiyedire/Ayedire, and Atakunmosa/Atakumosa East/West as spelling variants. This is a research normalization only.

| Direction | Median same-name coverage | Below 50% | Below 75% | Above 25% differently named overlap |
|---|---:|---:|---:|---:|
| GRID3 → OCHA | 80.60% | 2 | 13 | 13 |
| OCHA → GRID3 | 81.26% | 2 | 11 | 10 |

## 5. Priority cross-name allocation leads

The table reports the largest differently named overlaps for selected LGA polygons. Percentages are relative to the source LGA named in the first column.

| Source LGA | Same-name coverage | Largest differently named overlaps |
|---|---:|---|
| GRID3 Irepodun | 24.70% | OCHA Orolu 38.95%; Olorunda 26.17%; Odo-Otin 6.30% |
| GRID3 Ilesha West | 42.45% | OCHA Atakumosa West 26.78%; Ilesha East 17.24%; Obokun 8.30% |
| GRID3 Olorunda | 51.56% | OCHA Boripe 29.59%; Ifelodun 11.41%; Egbedore 5.20% |
| GRID3 Osogbo | 57.22% | OCHA Ede North 27.09%; Olorunda 8.81% |
| GRID3 Ifelodun | 59.92% | OCHA Odo-Otin 32.39%; Boripe 7.65% |
| GRID3 Ife East | 58.22% | OCHA Ife South 21.45%; Ife North 17.48% |
| OCHA Boripe | 41.82% | GRID3 Olorunda 30.32%; Obokun 15.42%; Ifelodun 8.30% |
| OCHA Ife North | 45.44% | GRID3 Ife South 37.04%; Ayedade 9.42%; Ife East 5.30% |
| OCHA Ede North | 52.95% | GRID3 Osogbo 24.79%; Ede South 15.80% |
| OCHA Isokan | 56.66% | GRID3 Ayedade 41.50%; Irewole 1.82% |
| OCHA Irepodun | 61.52% | GRID3 Egbedore 22.39%; Orolu 9.71%; Olorunda 6.40% |

### Asymmetric examples

- **Ilesha West:** GRID3's polygon has 42.45% same-name coverage and 57.55% overlap with other OCHA names, while OCHA Ilesha West is 99.97% covered by GRID3 Ilesha West. This is a directional geometry mismatch, not a simple one-to-one identity verdict.
- **Ife North / Ife South:** OCHA Ife North overlaps GRID3 Ife South by 37.04% of its area, while GRID3 Ife North retains 94.41% same-name coverage against OCHA. This deserves source-feature and neighbouring-polygon review.
- **Irepodun / Orolu / Olorunda:** GRID3 Irepodun's largest intersections are OCHA Orolu and Olorunda, but OCHA Irepodun still has 61.52% same-name coverage against GRID3. Do not infer a wholesale label swap.

## 6. What the evidence does and does not establish

It establishes that:
- Both pinned source partitions are internally complete and non-overlapping at the audit precision.
- Their Osun parent-state polygons have high but not perfect overlap.
- Several LGA polygons distribute substantial intersection area across differently named features in the other source.
- Some mismatches are asymmetric, so a blanket name-based or reciprocal swap rule would be unsafe.

It does not establish:
- Which source has the correct or legally authoritative LGA boundaries.
- That any differently named overlap is a true identity swap.
- That GRID3 or OCHA has a particular feature-level error.
- That the current OCHA repository snapshot has a complete historical acquisition trail. Its committed manifest still lacks the historical acquisition manifest and independent repeated-capture evidence.
- That these administrative polygons define Delyx or Emerson service-zone geometry.

## 7. Required evidence before adjudication

1. Obtain OCHA/OSGOF confirmation of the COD-AB geometry lineage and whether the 2025 review changed any Osun geometries.
2. Obtain GRID3 change history for the 2024-04-30 data edit and identify whether any Osun feature geometry or attributes changed.
3. Obtain original source-side identifiers and change history for the priority Osun pairs, beginning with Irepodun/Orolu/Olorunda, Ilesha West/Atakumosa West, and Ife North/Ife South.
4. Compare the relevant original source files and service metadata, preserving item IDs, timestamps, retrieval metadata, and SHA-256 hashes.
5. Keep every crosswalk candidate pending until independent evidence and human adjudication support a decision.

## 8. Safety boundary

This audit is diagnostic only. It did not approve mappings, change canonical geography, attest a dataset, alter service-zone geometry, activate Delyx or Emerson, or write to production. No production database or Render action was performed.
