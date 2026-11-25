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

## Committed polygon discrepancy triage (2026-11-25)

The three-source sampled-boundary diagnostic is available at `data/reference/nigeria/nigeria-three-source-polygon-boundary-diagnostics.json`. It is a triage instrument, not a polygon overlay or a legal boundary determination. It samples source boundaries at 250m spacing and reports directed point-to-sampled-boundary distances.

The largest GRID3-to-OCHA State discrepancies by directed 95th-percentile sampled distance are:

| State | GRID3 → OCHA p95 | Maximum sampled distance | OCHA → OSGOF p95 |
|---|---:|---:|---:|
| Delta | 20.9 km | 30.6 km | 1.0 km |
| Rivers | 19.3 km | 26.5 km | 3.4 km |
| Adamawa | 8.2 km | 18.9 km | 2.5 km |
| Sokoto | 8.1 km | 12.0 km | 3.5 km |
| Zamfara | 8.1 km | 12.0 km | 5.7 km |
| Taraba | 8.1 km | 14.8 km | 4.6 km |
| Kebbi | 6.1 km | 20.5 km | 5.4 km |
| Gombe | 5.6 km | 9.9 km | 0.9 km |
| FCT | 5.5 km | 5.8 km | 2.9 km |
| Niger | 5.3 km | 12.3 km | 1.9 km |
| Benue | 5.2 km | 10.9 km | 6.0 km |
| Bayelsa | 4.9 km | 12.9 km | 3.6 km |

These values do not prove that a source is wrong. Large p95/max distances can arise from source vintage, generalization, geometry construction, coastal/island treatment, topology defects, or actual boundary differences. The next review must inspect exact polygon overlays and the localized discrepant edge sections, not infer a correction from the distance metric.

### Source independence and vintage

- OCHA COD-AB states a boundary validity date of 2019-04-17 and attributes its source lineage to OSGOF, eHealth Africa and the UN Cartographic Section.
- GRID3 attributes its data to eHealth Africa and Proxy Logics; its State and LGA layers have different data-last-edit dates (2022-12-15 and 2024-04-30 in the captured source metadata).
- Therefore OCHA and GRID3 are not presumed independent, and OCHA versus the OSGOF LGA-derived reference is not independent corroboration. Their shared or overlapping lineage must be documented before evidence is weighted.
- The OSGOF GeoJSON is committed, but its acquisition manifest and independent lineage documentation are not committed alongside it. Its source identity, vintage, licence and geometry construction remain review items.

### Reproducible next-stage evidence

The OCHA reference-integrity workflow also runs:
- synthetic tests for the localization and polygon-overlay algorithms;
- a 37-State polygon overlay report across GRID3, OCHA and OSGOF;
- point-to-continuous-segment localization for Delta, Rivers, Adamawa, Sokoto and Zamfara at a 1,000m review threshold.

The generated reports are retained as CI artifacts for human inspection. No generated discrepancy is an approved mapping, and no geometry, canonical State/LGA record, ServiceZone or production database row is changed.

