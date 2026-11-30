# Nigeria candidate adjudication register — first mapping pass

**Generated:** 30 November 2026  
**Status:** candidate mappings only; all decisions remain pending human adjudication.

## What was completed

The first-pass comparison was converted into a feature-level adjudication register containing 2,322 rows: 774 GRID3 features, 774 OCHA comparison features, and 774 OSGOF reference features. Each non-reference row retains its source feature code/name/parent State, proposed OCHA comparison code/name, matching method, IoU, source-area coverage, review priority, decision fields, and approval gate.

OCHA is a comparison anchor only. Its use here does not declare OCHA the legal or canonical authority. OSGOF remains a reference source whose acquisition lineage and independence from COD-AB have not been established.

## Corrections made during the pass

### 1. OSGOF parent-State aliases

The initial join left 44 OSGOF features unmatched because their parent State strings were `Akwa lbom` (31 features) and `Nassarawa` (13 features). After explicit parent-State alias normalization to `Akwa Ibom` and `Nasarawa`, polygon comparison in EPSG:6933 found positive-area candidates for all 44.

- 42 of the 44 have unique normalized-name candidates after State alias normalization.
- 2 require spatial-only review: `Nasarawa` and `Nasarawa-Eggon`.
- One of the 42 name matches, Keffi, has IoU 0.4846 and is elevated to P1 geometry review despite its name match.
- The corrected OSGOF candidate set has 774 distinct OCHA comparison codes, with no duplicate target codes in this pass.

This fixes a search constraint; it does not prove identity or approve the crosswalk.

### 2. GRID3 reciprocal best-overlap conflicts

The first export retained exact-name candidates even when the review register flagged a reciprocal best-overlap conflict. The adjudication register now preserves both the exact-name counterpart and the reciprocal best-overlap candidate. In the two cases where they differ, neither is auto-selected.

- 73 GRID3 records are flagged as reciprocal different-name leads.
- 71 were already spatial-only candidates.
- 2 exact-name candidates conflict with the reciprocal best-overlap result: Isiala-Ngwa North and Isiala-Ngwa South. Both remain P0 human adjudication cases.

GRID3 has 774 distinct candidate OCHA comparison codes in this pass, but uniqueness does not make the mappings approved.

## Current candidate counts

- GRID3: 774 source features; 774 distinct candidate OCHA comparison codes.
- OSGOF reference: 774 source features; 774 distinct candidate OCHA comparison codes after State-alias correction.
- OSGOF name-based candidates: 756 (714 original normalized-name/parent-State matches plus 42 after State alias correction).
- OSGOF spatial-only candidates: 18 (16 from the original same-State search plus 2 after State alias correction).
- OSGOF unmatched after this candidate pass: 0. This is not a zero-risk or approval claim.
- OCHA: 774 reference inventory rows; not canonical approvals.

## Review priorities

1. P0: 73 GRID3 reciprocal different-name leads.
2. P0: 16 OSGOF spatial-only candidates.
3. P0/P1: 2 OSGOF State-alias spatial-only candidates.
4. P1: 35 GRID3 low-IoU exact-name cases plus the OSGOF Keffi alias/name match (IoU 0.4846).
5. P2: remaining name-and-geometry cases and OSGOF lineage review.
6. Separate priority cluster: Osun, where both source datasets partition their own State polygons but cross-source LGA allocations differ materially.

## Mandatory safeguards

- Every row remains `approval_eligible=false`.
- `candidate_canonical_code_unverified` is a proposed comparison key, not a canonical database ID.
- No mapping approval, canonical geography mutation, dataset attestation, production DB write, service-zone mutation, or deployment occurred.
- OSGOF is not treated as independent corroboration until its lineage and relationship to COD-AB are verified.
- Spatial overlap is screening evidence, not proof of administrative identity or legal boundary status.
- The earlier 714-versus-715 OCHA–OSGOF normalized-name count discrepancy remains a separate reproducibility item; it must not be silently rounded or overwritten.

## Generated artifacts

The associated working files produced for this pass are:

- [Full three-source register](../../data/reference/nigeria/adjudication/nigeria-candidate-adjudication-register-v2.csv)
- [Priority queue](../../data/reference/nigeria/adjudication/nigeria-candidate-adjudication-priority-queue-v2.csv)
- [Batch 01 priority review](../../data/reference/nigeria/adjudication/nigeria-adjudication-batch-01-priority.csv)
- [Osun focused review](../../data/reference/nigeria/adjudication/nigeria-osun-grid3-crosswalk-review.csv)
- [OSGOF parent-State alias recheck](../../data/reference/nigeria/adjudication/nigeria-osgof-parent-state-alias-spatial-recheck.csv)
- [Manifest](../../data/reference/nigeria/adjudication/manifest-v2.json)
- [Artifact README](../../data/reference/nigeria/adjudication/README.md)

These are working review artifacts. Before they become repository-controlled reference data, their exact file hashes, source manifests, generation procedure and review workflow must be committed together.
