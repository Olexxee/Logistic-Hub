# Nigeria provisional canonical boundary mapping — 30 November 2026

## Decision

Proceed with a complete provisional mapping now. Do not wait for OSGOF's response before constructing the working crosswalk. Treat the official response as a future reconciliation source and version any corrections.

## Baseline

- Geometry source: pinned GRID3 Nigeria Operational Administrative Boundaries release.
- Canonical identity inventory: existing Nigeria Administrative Divisions Dataset release 2026.06.
- Mapping artifact: `data/reference/nigeria/provisional/grid3-to-canonical-provisional-crosswalk-v1.csv`.
- Coverage: 37 States + 774 LGAs = 811 source-to-canonical candidate assignments.

## Mapping results

| Candidate basis | Count | Treatment |
|---|---:|---|
| Normalized State-name match | 37 | Provisional State identity |
| Normalized parent-State + LGA-name match | 741 | Provisional LGA identity |
| Curated research name lead | 32 | Provisional lead; requires evidence |
| Statutory name correction lead | 1 | Provisional lead; requires instrument/evidence |

The 33 research/statutory leads complete the candidate map but are not promoted to verified identity. The old candidate draft's database record IDs are deliberately excluded; stable canonical source IDs and codes are used so the mapping can be resolved against the current database snapshot.

## Spatial conflict handling

The current GRID3/OCHA comparison register is joined by the unique GRID3 LGA source code and exact source name. It contributes comparison metadata only.

- 73 reciprocal different-name overlap leads remain explicitly flagged.
- 35 additional low-IoU exact-name cases remain explicitly flagged.
- The two Isiala-Ngwa reciprocal conflicts retain both the exact-name counterpart and best-overlap alternative in the review fields.
- OCHA remains a comparison anchor, not the canonical authority.
- OSGOF lineage is not assumed independent of OCHA.

The provisional canonical target is a working hypothesis. It does not erase the conflict flags or claim that geometry overlap proves legal identity.

## Runtime and production boundary

This phase creates a versioned, reproducible reference crosswalk only. It does not:
- modify Country, State or LGA records;
- modify stored source geometries;
- create or approve production mapping rows;
- mark GRID3 as VERIFIED;
- attest the dataset;
- change service-zone geometry, availability, pricing or activation.

The live resolver still requires approved identity mappings and a verified dataset. This is intentional. The mapping work can proceed now without making parcel serviceability depend on unreviewed assignments.

## Reconciliation when OSGOF responds

Create v2 rather than overwriting v1. Compare OSGOF's official identifiers, hierarchy, provenance and geometry against the provisional canonical targets. Record each change with old target, new target, evidence, reason, reviewer and effective date. Re-run the complete identity, topology, snapshot-digest and service-zone containment checks before any approval or activation.

## Verification criteria for this phase

- 37 unique State source features map to 37 unique canonical State source IDs.
- 774 unique GRID3 LGA source codes map to 774 unique canonical LGA source IDs.
- Every LGA's canonical parent State agrees with its source parent-State mapping.
- All assignments remain pending and non-operational.
- All 73 reciprocal conflicts and 35 low-IoU cases remain visible.
- Rebuild verifies the comparison-register SHA-256 and pinned GRID3 source version.
