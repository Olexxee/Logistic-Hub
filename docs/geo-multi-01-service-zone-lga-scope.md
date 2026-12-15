# GEO-MULTI-01 — Service-zone geographic scope and compatibility migration

## Status

Schema and migration foundation only. This phase does not change activation, readiness, booking resolution, service-zone administration, or frontend behaviour.

## Domain contract

A service zone has one parent State and one operational polygon. Its administrative LGA associations are represented separately through `service_zone_lgas`, allowing a future zone to associate with multiple LGAs within its parent State.

- `STATE_WIDE`: retains the existing State-wide meaning and has no selected-LGA associations.
- `SELECTED_LGAS`: represents an explicit set of one or more LGAs.
- The legacy `service_zones.lgaId` column remains in place during the compatibility period. Existing non-null values are retained and backfilled into the join table.
- Composite foreign keys enforce that every associated LGA belongs to the same State as the service zone.
- Service-zone IDs, saved polygons, activation state, pricing rows, booking references and route IDs are not rewritten by this migration.

## Migration

`20261212090000_geo_multi_01_service_zone_lga_scope`

The migration adds the enum and scope column, creates the association table, and backfills existing LGA-specific zones. Existing null-`lgaId` zones are classified as `STATE_WIDE`; existing non-null-`lgaId` zones are classified as `SELECTED_LGAS` and receive one association row.

The migration is additive. It does not activate zones, approve boundary mappings, change operational scopes, or modify production data by itself. It must be applied only through the separately approved migration process.

## Compatibility boundary

This migration intentionally does not make the application multi-LGA capable. Existing application code continues to use the legacy `lgaId` field until later phases update and test every consumer. Do not create multi-LGA zones through direct database writes before those phases are deployed.

## Verification

- `node --test test/service-zone-multi-lga-schema.test.js` — static schema/migration contract regression tests.
- `npx prisma validate` — schema validation, requiring the repository's supported Node.js runtime and a valid Prisma environment.
- A PostgreSQL migration rehearsal against a disposable database is still required before any production migration.
- Later phases must add transactional repository tests, activation/readiness tests, booking-resolution tests, overlap tests, and frontend/API contract tests.

## Explicitly out of scope

No geometry clipping or replacement; no Delyx/Emerson LGA association assignment; no GRID3 mapping approval; no activation; no route-pricing or booking mutation; no Neon-to-Prisma-Postgres migration.

---

## 9. 15 December 2026 implementation status correction

The schema foundation described above is present, but the later State-only implementation does not expose selected-LGA membership in the current admin create/update API. The current admin create path explicitly creates a State-wide zone; the frontend states that every LGA is included automatically. The existence of `service_zone_lgas` must not be interpreted as proof that selected-LGA activation is operationally supported end to end.

The target has changed: a State region is activated independently, then administrators explicitly select LGAs and attach services per LGA. This requires a per-LGA service activation model; the current zone-level `ServiceAvailability` key cannot represent different service sets across LGAs.

Before selected-LGA rollout, fix the booking resolver's single-zone shortcut so that a `SELECTED_LGAS` region cannot resolve coordinates from an unselected LGA. Also update dispatch coverage and route/hub endpoint resolution. See [the topology audit](engineering/service-region-lga-service-capability-topology-audit.md).
