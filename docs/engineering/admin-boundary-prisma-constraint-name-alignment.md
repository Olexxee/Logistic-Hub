# Administrative-boundary Prisma constraint-name alignment

**Status:** Schema metadata correction only. No database migration is required.

## Finding

The disposable-PostgreSQL CI job applies all 59 committed migrations successfully and reports migration history up to date. The following schema-drift diff then reports only name mismatches on the administrative-boundary tables:

- administrative_boundary_datasets_sourceKey_verificationStatus_i
- The feature, state / lga_state, and reviewer foreign keys on both mapping tables.
- administrative_boundary_state_mappings_datasetId_reviewStatus_i

The SQL migrations created these explicit names. Prisma's default inferred names are shorter or otherwise different, so prisma migrate diff reports physical renames even though the deployed columns, indexes, and relationships are otherwise the intended ones.

## Correction

The Prisma datamodel now uses explicit map names matching the existing PostgreSQL objects. This changes Prisma metadata only; it does not rename a database object or add a migration.

The LGA review-status index already fits PostgreSQL's 63-character identifier limit and did not appear in the failing diff, so it remains unchanged.

## Verification required

The pull request must pass:

1. npx prisma validate
2. npx prisma generate
3. Applying every committed migration to disposable PostgreSQL
4. npx prisma migrate status
5. npx prisma migrate diff --from-url DATABASE_URL --to-schema-datamodel prisma/schema.prisma --exit-code
6. The downstream API and PostgreSQL integrity tests that were previously skipped after schema drift failed.

No production database, migration history, canonical geography, or service-zone record was changed.

## Integration-suite fixture corrections exposed by enabling the full job

The schema-drift check previously stopped the CI job before the PostgreSQL integration suite ran. Once the physical constraint names were aligned, four latent test failures became visible. The fixtures were corrected without weakening runtime safeguards:

- Partner-agreement integration now uses a different administrator to approve agreements created by the first administrator, preserving the anti-self-approval rule.
- Partner quote lifecycle integration now mounts the actual customer parcel-bookings router rather than only the admin partner-pricing router.
- The integration quote concurrency test injects a deterministic service-zone resolver because it tests PostgreSQL quote concurrency, not canonical geography resolution. Geographic coordinate resolution and attestation remain covered by dedicated tests.
- Hub discovery integration seeds an already-active zone fixture directly because its subject is public discovery; zone activation readiness remains separately guarded by verified canonical-boundary attestation.

These changes alter tests and an optional service dependency-injection seam only. The default production resolver is unchanged.
