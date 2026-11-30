# GEO-10 — Scoped provisional administrative geography for Osun operations

## Decision

The GRID3-to-canonical crosswalk is accepted as a **provisional operational identity map for Osun State only**. It is not a legal boundary certification and does not change the formal identity-mapping review status.

The OSGOF evidence request remains open. Its eventual response is reconciled as a new crosswalk version; it is not a prerequisite for the initial Osun operational rollout.

## Pinned release

- Source: `GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES`
- Source version: `78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9`
- Canonical inventory: Nigeria Administrative Divisions Dataset `2026.06`
- Crosswalk: `data/reference/nigeria/provisional/grid3-to-canonical-provisional-crosswalk-v1.csv`
- Crosswalk SHA-256: `3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e`
- Allowlisted rollout scope: Osun State (`NG-OS`), one State feature and all 30 LGA features. This is the configured scope target; it is not an assertion that the production scope record has been enabled.

## Runtime policy

- Fully verified datasets retain the existing nationwide resolver path.
- A PENDING GRID3 dataset can be used only when an explicit database operational-scope record exists for an allowlisted State.
- The current allowlist contains only `NG-OS`.
- The scope is pinned to the crosswalk SHA-256 and the current canonical geography snapshot digest.
- Every source feature must be imported, structurally validated and geometrically valid.
- The State mapping and all 30 LGA mappings remain `PENDING`, use mapping method `PROVISIONAL_CROSSWALK_V1`, and carry the pinned crosswalk digest in evidence.
- Resolver output is restricted to the enabled State's State/LGA polygons. Other States remain unresolved and cannot be activated against this provisional dataset.
- Parcel service-zone activation and booking-time coordinate resolution both use this same scoped resolver.
- Canonical State/LGA snapshot drift invalidates the operational scope until it is reconciled.

## Deployment prerequisite

The additive migration is `prisma/migrations/20261130130000_provisional_admin_operational_scopes/migration.sql`. It must be applied to the production database before the scope endpoint can create the operational-scope record. The 30 November Render deployment is live, but its production build command is `yarn` and start command is `npm run start`; neither invokes `prisma migrate deploy`. Therefore, do not infer that the scope table exists merely because the API deployment is live.

The production Render service was observed with build command `yarn` and start command `npm run start`; unlike staging, it does not currently run `prisma migrate deploy` during build. Do not assume a source deployment applies this migration. Until the migration is applied, the shared resolver deliberately preserves the previous fail-closed behavior and the scope endpoint returns `PROVISIONAL_SCOPE_SCHEMA_MIGRATION_REQUIRED`.

Apply the migration through the guarded option now included in the existing **Logistic Hub production database migration** GitHub Actions workflow:

1. Open [the production migration workflow](https://github.com/Olexxee/Logistic-Hub/actions/workflows/production-neon-migration.yml).
2. Choose **Run workflow** on `main`.
3. Leave `restore_to_neon` set to `false`.
4. Set `apply_schema_migrations` to `true`.
5. Enter exactly `APPLY-PRODUCTION-SCHEMA-MIGRATIONS` in `confirm_schema_migrations`.
6. Leave the restore target at its default; it is not used when restore is disabled.

The workflow first creates and uploads the encrypted production backup. Before running Prisma, it compares the local migration directories with `_prisma_migrations` and refuses to proceed unless the only pending migration is `20261130130000_provisional_admin_operational_scopes`. It then applies that migration, verifies `prisma migrate status`, and confirms the new table exists. It does not create an operational scope or activate service zones.

The workflow uses the existing `SOURCE_DATABASE_URL` secret and the protected `production-migration` GitHub environment. The assistant cannot dispatch this workflow through the connected GitHub actions; it must be manually dispatched by a repository operator.


## Enabling the Osun scope

An active ADMIN or PLATFORM_OWNER calls:

```http
POST /api/v1/geography/admin/boundary-datasets/nigeria/provisional-operational-scopes
Content-Type: application/json
```

```json
{
  "stateCode": "NG-OS",
  "crosswalkSha256": "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e",
  "reason": "Provisional Osun operational rollout approved; reconcile against OSGOF evidence when received."
}
```

The endpoint is idempotent for the same dataset, crosswalk and canonical snapshot. It creates or updates the 31 provisional mapping records and the explicit operational-scope record in one serializable transaction, increments the dataset verification revision, and writes an operational audit event. It does not mark mappings APPROVED, attest the dataset, activate service zones, enable availability, or configure tariffs.

The exact pinned GRID3 dataset must already be imported. If it is missing or incomplete, the endpoint fails without creating a scope.

## Known residual risk accepted for this rollout

Osun's 30-LGA review set includes:
- 6 reciprocal different-name overlap leads;
- 7 additional low-IoU exact-name cases;
- remaining moderate-IoU name matches.

These are not silently resolved or reclassified. Their evidence remains in the provisional mapping rows and source crosswalk. This rollout accepts their use as provisional identity assignments for operational coverage; it does not claim that the source geometry is legally authoritative or that every polygon is an exact administrative boundary.

## Disabling the Osun scope

An active ADMIN or PLATFORM_OWNER can revoke provisional operational use without deleting mapping evidence:

```http
POST /api/v1/geography/admin/boundary-datasets/nigeria/provisional-operational-scopes/disable
Content-Type: application/json
```

```json
{
  "stateCode": "NG-OS",
  "reason": "Disable Osun provisional scope pending geometry reconciliation."
}
```

The operation marks the scope `DISABLED`, increments the dataset verification revision, and writes an audit event. The 31 identity mappings remain `PENDING`; service zones, availability and pricing are not changed. Repeated disable requests are idempotent.

## Reconciliation

When OSGOF responds:
1. Preserve v1 and its SHA-256.
2. Create a v2 crosswalk with source response identifiers, version and provenance.
3. Diff all Osun source-to-canonical assignments and geometries.
4. Record old and new targets, evidence, rationale, reviewer and effective date.
5. Re-run State/LGA hierarchy, topology, geometry validity and service-zone containment checks.
6. Supersede the scope through a controlled migration/API operation; do not rewrite historical audit evidence.
7. Add further States only through a separate explicit allowlist and scope approval.

## Non-goals

This policy does not certify legal boundaries, grant nationwide serviceability, automatically activate zones, enable non-Osun States, change pricing or availability, or waive service-zone overlap/containment checks.
