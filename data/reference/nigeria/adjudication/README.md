# Nigeria candidate adjudication artifacts

**Snapshot date:** 30 November 2026  
**Status:** candidate mapping only — pending human adjudication.

## Files

- [Full three-source register](nigeria-candidate-adjudication-register-v2.csv) — 2,322 rows; 774 features per source.
- [Priority queue](nigeria-candidate-adjudication-priority-queue-v2.csv) — 1,548 GRID3/OSGOF rows; excludes OCHA's reference-only inventory.
- [Batch 01 review subset](nigeria-adjudication-batch-01-priority.csv) — 168 higher-priority records.
- [Osun GRID3 review subset](nigeria-osun-grid3-crosswalk-review.csv) — all 30 Osun LGAs.
- [OSGOF State-alias recheck](nigeria-osgof-parent-state-alias-spatial-recheck.csv) — 44 features whose parent State labels required explicit alias normalization.
- [Manifest and integrity hashes](manifest-v2.json).

## How to interpret the register

The OCHA PCodes are comparison-anchor identifiers, not proof that OCHA is the legal or canonical authority. The field `candidate_canonical_code_unverified` is a proposed key only; it is not a canonical database ID or an approved mapping.

OSGOF lineage and independence remain unverified. It must not be treated as independent corroboration of OCHA COD-AB until source acquisition lineage is established.

Every row is pending. The reviewer decision, rationale, evidence reference, reviewer and review date fields are intentionally blank; `approval_eligible` is false throughout.

## Key findings

- GRID3: 774 distinct candidate OCHA comparison codes. 73 reciprocal best-overlap conflicts require explicit adjudication. Two of those retain conflicting exact-name and best-overlap targets: Isiala-Ngwa North and Isiala-Ngwa South.
- OSGOF: 774 distinct candidate OCHA comparison codes after parent-State alias normalization. The 44 apparent unmatched records were `Akwa lbom` (31) and `Nassarawa` (13); 42 yielded normalized-name candidates and 2 spatial-only candidates after correction. One normalized-name case, Keffi (IoU 0.4846), is separately elevated to P1 geometry review.
- The 16 original OSGOF spatial-only candidates remain unresolved identity decisions. The 44 State-alias records include 41 P2 name/geometry reviews, one P1 low-IoU name match (Keffi), and two P1 spatial-only reviews.
- The Osun subset contains 30 GRID3 LGAs: 6 reciprocal conflict leads, 7 low-IoU exact-name cases, and 17 moderate-IoU exact-name cases.

## Safety boundary

No canonical geography, production database, dataset attestation, service-zone geometry, availability, pricing, or activation state was changed. This register is an input to human adjudication, not an activation artifact.
