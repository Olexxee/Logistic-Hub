# Nigeria State crosswalk spatial review dossier

## Purpose

The State evidence attachment establishes administrative identity and source provenance. It does not certify the exact geometry of either GRID3 or OCHA State polygons. This phase creates a reproducible, source-pinned review dossier so human reviewers can inspect all 37 State geometry comparisons without altering adjudication decisions.

## Inputs

- nigeria-crosswalk-adjudication-register-state-evidence.json: the 844-entry adjudication register with five identity/provenance evidence items attached to each State decision. Every decision must remain pending.
- spatial-audit.json: the GRID3/OCHA spatial reconciliation audit. The builder verifies its exact SHA-256 and the four source snapshot hashes embedded in the audit.

## Commands

Run:

    npm run test:nigeria-state-spatial-review
    npm run db:build:nigeria-state-spatial-review

If the audit is stored elsewhere:

    npm run db:build:nigeria-state-spatial-review -- --audit=path/to/spatial-audit.json

The command writes a JSON dossier and Markdown review queue under data/reference/nigeria/. It is read-only with respect to the database and does not edit the adjudication register.

## Review ordering

The initial five records are ordered by ascending IoU, with symmetric difference area as a secondary triage signal. This prioritizes the largest relative polygon disagreement; it does not assert that any source is correct or that any boundary is legally wrong.

The dossier records directional coverage percentages, intersection, symmetric difference, source feature IDs, canonical candidate IDs, source snapshot hashes, and source vintage metadata. Reviewers must inspect the captured polygons themselves and determine whether the differences reflect source vintage, generalization, lineage, data errors, or documented administrative changes.

## Evidence limits

The five attached State evidence items support identity/provenance only. The Constitution establishes the legal administrative entities, not exact GIS boundaries. GRID3 and OCHA are not presumed to be independent publishers; OCHA attribution overlaps with eHealth Africa/OSGOF. GRID3 State data last-edit metadata is 2022-12-15, GRID3 LGA data last-edit metadata is 2024-04-30, and OCHA COD-AB boundary validity is 2019-04-17 (source review date 2025-10-30).

No decision can be approved by this report. A human reviewer must supply their own identity, timestamp, evidence and reasoned disposition. No canonical geography, ServiceZone, mapping record or database state is changed.
