# SB-02E — GRID3 to canonical geography identity mapping

## Status

Phase 1 implementation: mapping persistence and read-only validation are implemented on the feature branch. No mapping records are pre-approved or seeded because the source-to-canonical crosswalk still requires documented evidence and human review.

## Problem

Logistic Hub has three separate geography concerns:

1. `Country`, `State`, and `LGA` are the canonical application records. Their identity is based on the existing Nigeria geography seed and its reviewed canonical codes.
2. `AdministrativeBoundaryDataset` and `AdministrativeBoundaryFeature` store versioned GRID3 reference polygons and their original source identifiers.
3. `ServiceZone` represents operational coverage and is not an administrative boundary.

The GRID3 import and hierarchy checks validate source structure, source-code parent relationships, and spatial containment. They deliberately do not map GRID3 features to canonical records. GRID3 source codes and the canonical seed's codes belong to different source systems. A source hierarchy pass is not proof of canonical identity.

## Non-negotiable identity rules

- Never join GRID3 features to canonical geography by fuzzy name matching, normalized-name matching, array order, feature order, or assumed code equivalence.
- Preserve `sourceFeatureId`, `sourceCode`, `parentSourceCode`, source names, source version, and geometry unchanged as provenance.
- Treat source codes as source-local identifiers. In particular, do not assume `sourceCode` is globally unique across levels or dataset versions.
- A mapping must identify the exact boundary dataset version and exact feature record.
- An LGA mapping must reference both its canonical LGA and its canonical parent State. The database must enforce that the LGA belongs to that State.
- An approved mapping is explicit and reviewable. Unmapped, rejected, duplicated, or inconsistent mappings must never be used by coordinate resolution.
- New GRID3 versions do not silently inherit approvals. A changed source version requires a new reconciliation and approval process.
- No mapping operation may rename, re-key, activate, create, or delete canonical geography records.
- No mapping operation may create, modify, activate, or deactivate ServiceZones.

## Implemented persistence model

Use two mapping tables rather than one polymorphic table. This allows the database to enforce different State and LGA identity constraints cleanly.

### AdministrativeBoundaryStateMapping

- `id`
- `datasetId`
- `featureId` — exact STATE feature
- `stateId` — canonical State
- `reviewStatus` — `PENDING`, `APPROVED`, or `REJECTED`
- `mappingMethod` — explicit source/canonical crosswalk method
- `evidence` — JSON provenance, references, and reviewer notes
- `reviewedByUserId`, `reviewedAt`
- timestamps

Required uniqueness: one mapping per `(datasetId, featureId)`, and one mapped feature per canonical `stateId` within a dataset.

### AdministrativeBoundaryLgaMapping

- `id`
- `datasetId`
- `featureId` — exact LGA feature
- `stateId` — canonical parent State
- `lgaId` — canonical LGA
- `reviewStatus`, `mappingMethod`, `evidence`, reviewer fields, timestamps

Required uniqueness: one mapping per `(datasetId, featureId)`, and one mapped feature per canonical `lgaId` within a dataset. Use the existing composite canonical key `LGA(id, stateId)` so the database guarantees that the mapped LGA belongs to the mapped State.

Both tables must have foreign keys to the exact dataset feature and canonical geography. If Prisma cannot express a feature-level constraint (STATE versus LGA) as a database check, add a migration-level CHECK constraint. Do not rely only on application validation.

## Reconciliation workflow

1. Select one immutable GRID3 dataset version and one canonical Nigeria geography snapshot.
2. Produce a candidate reconciliation report. Candidate generation may use source codes, source parent codes, and exact canonical source crosswalks only where their provenance is documented. Names may be shown to reviewers as labels but are not identity keys.
3. Require a human-reviewed explicit crosswalk for every candidate. Record the evidence and reviewer.
4. Validate cardinality: exactly one approved State mapping for every expected State feature; exactly one approved LGA mapping for every expected LGA feature; no canonical State/LGA is mapped more than once in the same dataset.
5. Validate hierarchy: every approved LGA mapping's canonical State must equal the canonical State mapped from the GRID3 LGA's parent State feature.
6. Validate source topology separately. A mapping report cannot turn a failed or unverified geometry into a valid boundary.
7. Emit a read-only report with mapped, pending, rejected, missing, duplicate, and inconsistent counts. Any non-zero unresolved or inconsistent count blocks adoption.
8. Only a complete approved mapping set may be consumed by Phase 2's coordinate resolver.

## Phase 1 acceptance criteria

- The selected dataset version and canonical geography snapshot are explicit.
- The source-to-canonical crosswalk is supported by documented evidence, not inferred from similar labels.
- All 37 State-level features and all 774 LGA/FCT Area Council features have exactly one approved canonical mapping.
- Every LGA mapping's canonical parent agrees with the mapped GRID3 parent State.
- No mapping duplicates a canonical State or LGA within the dataset.
- Unresolved or ambiguous records fail closed.
- Automated tests cover missing mappings, duplicate mappings, wrong-level features, wrong-parent State/LGA combinations, rejected mappings, and dataset-version drift.
- A dry-run reconciliation produces a complete report without writes.
- Applying an approved mapping set is a separately gated operation; production writes require explicit approval and a reviewed dry-run.

## Current evidence and blocker

The current code confirms:

- The GRID3 importer preserves source feature IDs, source codes, parent source codes, source names, and dataset hashes.
- The hierarchy validator resolves LGA parentage only through exact `parentSourceCode` to a unique State `sourceCode` in the same dataset. Names are diagnostic labels only.
- The hierarchy validator reports source hierarchy and spatial containment; it does not prove canonical identity.
- The canonical seed uses its own State codes (`NG-*`) and LGA codes from the canonical reference dataset. The GRID3 importer does not populate a canonical crosswalk.
- The existing integrity validator warns that GRID3 LGA source codes may repeat; therefore sourceCode alone is not a safe feature key.
- The existing boundary-adoption documentation explicitly defers State/LGA foreign keys until a separately reviewed spatial identity mapping exists.

Therefore, this phase must not auto-approve mappings from names. The next implementation task is to obtain and review a source-to-canonical crosswalk with explicit provenance, then encode it in the two mapping tables and a deterministic validator. Until that evidence exists, coordinate resolution against GRID3 must remain disabled for administrative identity.

## Out of scope

- Coordinate-in-polygon resolution (Phase 2).
- Booking service changes (Phase 3).
- ServiceZone geometry changes or operational coverage redesign.
- Canonical State/LGA reseeding, renaming, or re-keying.
- Production database writes.


## Implemented code surface

- Prisma models: `AdministrativeBoundaryStateMapping` and `AdministrativeBoundaryLgaMapping`.
- Database constraints enforce exact dataset/feature association, STATE versus LGA feature level, uniqueness per dataset, one-to-one canonical mapping within a dataset, and LGA-to-State composite identity.
- Approval requires reviewer identity and review timestamp. Mapping rows retain the canonical geography snapshot key, mapping method and evidence.
- Read-only command: `npm run db:verify:nigeria-boundary-identity-mapping`. It reports missing, pending, rejected, duplicate, wrong-parent and snapshot-drift mappings; it never writes data.
- No mapping seed or production mutation is included. A verified report is impossible until the explicit crosswalk is supplied and reviewed.
