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


## Authoritative boundary evidence path

For material boundary discrepancies, the review must distinguish entity identity from the legally or administratively determined boundary line. The preferred escalation sources are:

- National Boundary Commission (NBC): https://boundarycommission.gov.ng/about-us/ — the Commission states that its mandate includes defining, delineating, delimiting and determining Nigeria's internal boundaries. It reports 86 internal boundaries between the States and FCT and says this work is undertaken with the affected States and relevant government agencies.
- NBC Department of Internal Boundaries: https://boundarycommission.gov.ng/department-of-internal-boundaries/ — its described work includes searches for delimitation records, joint field investigations, provisional demarcation, and investigation or resolution of reported boundary disputes.
- Office of the Surveyor-General of the Federation (OSGOF), Internal Boundaries Department: https://osgof.gov.ng/internal-boundaries/ — its functions include interstate boundary delineation/demarcation, maintenance of boundary vistas, liaison with NBC, and resolving lingering interstate boundary issues.

For a disputed State edge, request or locate the actual delimitation instrument/record, approved survey or demarcation plan, field investigation record, and any relevant State Boundary Committee record. A general administrative map or publisher feature record is not a substitute for these.

The UN Geospatial Nigeria page identifies OSGOF as the National Geospatial Information Authority and lists a validated administrative-units polygon dataset with temporal validity through 2024-08-08: https://www.un.org/geospatial/en/data/nga. This is a candidate additional OSGOF reference snapshot to acquire and hash-pin. It has not been acquired or compared in this implementation, and must not be treated as independent corroboration until its provenance is established. OCHA COD-AB already attributes its source lineage to OSGOF, eHealth Africa and the UN Cartographic Section.

These institutional mandates establish where authoritative boundary evidence should be sought; they do not resolve any of the five pending State cases by themselves.
