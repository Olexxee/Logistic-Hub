# GEO-13 — Lagos and Ekiti boundary activation readiness (superseded)

> **Superseded direction:** GEO-14 replaces mandatory boundary-first booking identity with canonical State/LGA directory validation and optional spatial inference. Retain this document as the historical record of the earlier Lagos/Ekiti boundary activation plan; do not use it as the active implementation sequence. See [GEO-14](geo-14-canonical-administrative-identity.md).

**Historical status:** Audit queued; no Lagos/Ekiti production activation is claimed.  
**Target workstream:** Read-only production audit first, followed by reviewed, state-by-state implementation and activation.  
**Predecessor:** GEO-12 reviewed scoped boundary resolution and service-zone activation.

## Objective

Determine what is actually required to activate service regions in Lagos and Ekiti using the current canonical geography, boundary-evidence, operational-scope and service-zone contracts. Do not infer readiness from the existence of State/LGA names, imported polygons, a successful build or the previous Osun rollout.

## Scope

- States: Lagos and Ekiti.
- Administrative levels: State and every LGA intended for activation.
- Operational service: inspect configured service capabilities and service availability independently. Do not assume every LGA or every service should be activated.
- Geography: inspect the exact current source dataset, canonical snapshot, mapping/crosswalk evidence, operational scopes and service-zone geometries.
- Runtime: inspect current production records and effective windows using a read-only, least-privilege diagnostic role.

## Audit sequence

### 1. Establish current production truth

Record production project/branch/database identity, database version, inspected commit, timestamp, role and read-only safeguards. Confirm live migration history and the actual existence/shape of relevant geography tables. Do not rely on an old audit, local database, generated Prisma types or an assumed migration state.

### 2. Verify source and canonical identity

For Lagos and Ekiti, report dataset ID, source name, revision/status, manifest and file hashes; State/LGA source feature IDs, source codes/names and geometry hashes; canonical State/LGA IDs, codes/names and parent-State relationships; mapping status/method/review evidence; snapshot key/digest/freshness; and missing, duplicate, ambiguous, stale or conflicting mappings.

Do not convert a source candidate into an approved canonical identity by fuzzy name matching or code similarity.

### 3. Verify operational-scope eligibility

Determine whether current operational-scope records and policy explicitly permit Lagos and Ekiti. Identify whether scope is State-specific, dataset-specific, revision-pinned or crosswalk-pinned. Check whether enabling either State would accidentally widen another State's scope or permit unrelated pending mappings.

A nationwide pending/unattested dataset must not be treated as globally approved merely because two State scopes are requested. GRID3 is operational reference material, not legal/cadastral certification.

### 4. Verify geometry and hierarchy

Run deterministic checks against pinned source and canonical target geometries: geometry validity and CRS; coordinate range/precision; LGA containment within the correct State; positive-area overlap and duplicate features; State-minus-LGA residuals and LGA-union-outside-State residuals; source-to-canonical overlay evidence; and provenance for any repair, clipping or transformation.

Keep diagnostic samples distinct from exhaustive topology results. Do not call a State fully covered from a few sampled points.

### 5. Verify service-region configuration

For each intended LGA, inspect existing ServiceZone records and State/LGA associations; polygon validity and containment under the selected canonical geography mode; active/inactive lifecycle state; effective service availability by service type and time window; duplicate memberships, ambiguous associations and prohibited overlaps; and whether the configured service capability is supported by the backend.

Do not conflate State selection, LGA membership, service capability, per-LGA availability, route availability, pricing and dispatch capacity.

### 6. Produce a blocker matrix and proposed activation plan

The audit output must include one row per State/LGA/service combination, with evidence references and explicit status:

- IDENTITY_BLOCKED
- SOURCE_EVIDENCE_BLOCKED
- SCOPE_BLOCKED
- GEOMETRY_BLOCKED
- ZONE_CONFIGURATION_MISSING
- AVAILABILITY_NOT_CONFIGURED
- READY_FOR_REVIEW
- ACTIVE (only when verified from production)

Separate hard blockers from optional operational readiness signals such as driver coverage, partner capacity, hubs and tariffs. State exactly which are required for the requested service and which are independent.

## Activation safeguards

- First pass is strictly read-only.
- No mapping approval, dataset attestation, scope enablement, polygon mutation, service-zone activation, availability creation, tariff publication or backfill is authorized by this audit document.
- Before any write, produce a reviewed change set listing exact target IDs, current values, intended values, invariants, transaction boundaries, audit reason, rollback/compensation procedure and expected readiness response.
- Execute one State at a time under REVIEWED_SCOPED; verify postconditions before proceeding to the next State.
- Preserve source provenance and historical review decisions. Never overwrite evidence to make a readiness check pass.
- Do not weaken freshness, containment, overlap or fail-closed checks to force activation.

## Acceptance criteria

The audit is complete only when every intended Lagos and Ekiti LGA is accounted for (including excluded LGAs and reasons); source identity, canonical identity, scope eligibility and geometry evidence are independently verified; existing zone membership and service availability are reconciled with the actual database; a reproducible State/LGA/service blocker matrix exists; a minimal ordered reviewed activation plan exists without unapproved production writes; and Admin readiness is compared with database evidence.

## Relationship to prior geography records

GEO-12 describes the Osun-scoped resolver and activation contract as evidenced at its own date. It does not establish Lagos or Ekiti readiness. GEO-13 must record differences in source revision, crosswalk, mapping evidence, operational-scope rules, geometry and service configuration rather than silently extending Osun assumptions.
