# Provisional Nigeria canonical crosswalk

**Snapshot:** 30 November 2026  
**National status:** PROVISIONAL — NOT APPROVED FOR NATIONWIDE OPERATIONAL USE  
**Scoped exception:** Osun State only, under `OSUN_PROVISIONAL_SCOPE_V1`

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

Every row remains `PENDING`, `approval_eligible=false`, and `operational_use_allowed=false`. The national dataset remains `PENDING`; this phase does not mark GRID3 `VERIFIED`, approve national mappings, mutate canonical geography, or certify legal boundaries.\n\nA separate, explicit code policy permits the pinned crosswalk and pinned GRID3 geometry to support parcel administrative resolution and parcel service-zone containment checks **only for Osun State**. The runtime verifies the exact source version, crosswalk SHA-256, database manifest, all 31 Osun source features, each stored geometry SHA-256, the one-to-one 30-LGA canonical code mapping, and canonical parent-State relationships. The policy does not enable any other State. Six reciprocal different-name leads and seven low-IoU exact-name cases remain unresolved and are exposed as risk metadata; four Osun rows use curated research leads. Their provisional targets are accepted for this limited rollout, not represented as independently verified identities.\n\nThis scoped policy does not activate a service zone, create availability, configure pricing, add dispatch coverage, or enable cross-State routes. Each zone must still pass the existing boundary, containment, overlap, active-State, availability, and service-specific readiness checks. OSGOF's eventual response must be reconciled as a new crosswalk version and may revoke or change this scope.
