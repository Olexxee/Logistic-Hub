# GEO-MULTI-04 — Selected-LGA activation integrity

**Status:** Implementation in progress.  
**Base:** GEO-MULTI-03 merged to `main` at `f6f234cd626872ed275b3a61099da75be95b69c6`.  
**Scope:** Admin activation-time canonical validation and overlap validation for selected-LGA service zones.  
**Production safety:** No production database access, migrations, data writes, zone activation, LGA association assignment, geometry mutation, pricing changes, or booking changes.

## Audit findings

- Readiness assessment already loads `lgaAssociations` and validates selected-LGA geometry against the union of associated canonical LGA boundaries.
- The activation overlap query loaded active zones without their `lgaAssociations`. When a State-wide zone was activated while an active multi-LGA zone overlapped it under the permitted nested-overlap rule, the second canonical-validation pass could incorrectly report the active multi-LGA zone as unmapped.
- The activation audit snapshot only emitted `canonicalLgaContainment` for legacy `lgaId` zones. Multi-LGA zones have a null legacy `lgaId`, so the audit evidence omitted the successful selected-LGA containment result and associated canonical LGA IDs.

## Corrections

- Load active-zone LGA and selected-LGA association relations for canonical validation.
- Record selected-LGA containment status and the sorted canonical LGA IDs in the immutable activation-readiness audit snapshot.
- Add regression coverage for multi-LGA activation against a State-wide fallback and for State-wide activation against an overlapping active multi-LGA zone.
- Keep the explicit Admin activation action and Serializable transaction requirement unchanged.

## Acceptance

- Multi-LGA activation must validate the entire service-zone polygon against the union of every associated canonical LGA geometry.
- A permitted same-State selected-LGA/State-wide nested overlap must not fail due to missing relation data.
- Same-level, cross-State, and non-contained overlaps remain rejected.
- Failed activation must not mutate the zone or write an activation audit event.
- Readiness and activation must expose equivalent canonical containment evidence.
- Focused tests, full backend regression, Prisma/schema validation, OpenAPI validation, topology verification, and Nigeria hierarchy verification must pass on the final PR head.

## Explicit exclusions

- Do not automatically assign associations to Delyx or Emerson.
- Do not activate, deactivate, or edit any production service zone.
- Do not migrate or write production data.
- Do not change saved zone polygons, pricing, route availability, driver coverage, or bookings.
