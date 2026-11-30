# Provisional Nigeria canonical crosswalk

**Snapshot:** 30 November 2026  
**Status:** PROVISIONAL — NOT APPROVED FOR OPERATIONAL USE

## Files

- `grid3-to-canonical-provisional-crosswalk-v1.csv` — 811 provisional source-to-canonical identity assignments (37 States and 774 LGAs).
- `manifest-v1.json` — source versions, counts, controls and SHA-256 integrity values.

## What this does

This crosswalk assigns every pinned GRID3 State/LGA feature to a proposed canonical identity from the existing Nigeria Administrative Divisions Dataset (release 2026.06). It uses stable canonical `sourceId` and `code` values, not database record IDs from an older database snapshot.

The CSV also carries the latest GRID3/OCHA comparison metadata for every LGA. OCHA is only a comparison anchor; its PCodes are not used as canonical identifiers.

## Mapping classes

- 37 State candidates: normalized State-name matches.
- 741 LGA candidates: normalized parent-State and LGA-name matches.
- 32 LGA candidates: curated research leads.
- 1 LGA candidate: statutory name-correction lead.

The latter 33 are included so the map is complete, but are visibly classified as provisional leads rather than treated as established identity.

## Unresolved geometry evidence

- 73 reciprocal different-name overlap leads remain flagged.
- 35 additional low-IoU exact-name cases remain flagged.
- The exact-name and best-overlap alternatives are retained in the CSV; no spatial conflict is silently resolved.

## Rebuild

Run:

```bash
node scripts/build-nigeria-provisional-canonical-crosswalk.js
```

The builder verifies the adjudication register SHA-256 against `manifest-v2.json`, verifies the pinned GRID3 source version, checks 37/774 coverage, enforces unique source and canonical targets, validates parent-State assignments, and writes the CSV and manifest.

## Safety boundary

Every row is `PENDING`, `approval_eligible=false`, and `operational_use_allowed=false`. This is a working identity map, not a human approval, canonical database mutation, dataset attestation, legal boundary certification, or service-zone activation. The production resolver continues to require approved mappings and a verified dataset. OSGOF's eventual response can be reconciled as a new version without losing this baseline.
