# GEO-11 — Importing the complete pending Nigeria crosswalk

## Purpose

Import the pinned GRID3-to-canonical identity crosswalk (37 State-level units and 774 LGAs/Area Councils) into the exact imported GRID3 dataset. This is an evidence-preserving database import, not a nationwide operational rollout.

## Preconditions

- The exact GRID3 release is imported and contains 811 structurally validated features.
- The canonical Nigeria inventory contains 37 States and 774 LGAs/Area Councils.
- The pinned crosswalk CSV and manifest hashes match the constants in the importer.
- No State or LGA mapping rows already exist for this dataset. If any exist, stop and reconcile them; do not delete, overwrite, or auto-merge them.
- Run this import before enabling the Osun operational scope. The Osun scope endpoint creates/updates its 31 mappings and must remain the only operation that enables Osun operational use.

## Execution

Run a dry-run first:

```bash
npm run db:apply:nigeria-pending-crosswalk
```

Review the exact dataset ID, source version, canonical snapshot digest and counts. Expected counts are 37 State mappings, 774 LGA mappings, 811 total.

Apply only after review:

```bash
npm run db:apply:nigeria-pending-crosswalk -- --apply --confirm-production --actor-user-id=<active-admin-id>
```

Production execution requires explicit confirmation. The actor must be an active user with the `ADMIN` role (the Prisma `UserRole` enum does not define `PLATFORM_OWNER`).

## Safety properties

- All 811 mappings are written with review status PENDING.
- No mapping is approved or marked approval-eligible.
- No operational scope is created, enabled, or written to the dataset manifest.
- No service zone, availability, pricing, route, booking, or canonical geography record is modified.
- Source feature identity, parent hierarchy, geometry hash, pinned crosswalk hash, source version and canonical snapshot digest are checked.
- A partial or conflicting mapping set causes a hard failure before writes.
- The database writes and audit event occur in one serializable transaction.
- Re-running an exact already-applied import is a no-op; any drift or partial state requires controlled reconciliation.

## Next separate operation

After this import is verified, the existing authenticated Osun provisional operational-scope endpoint may be used under GEO-10. That endpoint alone creates the Osun scope record and updates the 31 Osun mapping evidence records. This importer does not make any State operational.
