# Production database migration: Prisma Postgres to Neon

## Status and safety boundary

This runbook migrates the live Logistic Hub PostgreSQL database while keeping the Prisma Postgres source authoritative until a separately approved application cutover.

The GitHub Actions workflow is manual only:

- `.github/workflows/production-neon-migration.yml`
- It never changes application deployment configuration or `DATABASE_URL`.
- It never modifies or deletes the Prisma source.
- It refuses to restore into a Neon database that already contains user objects.
- Every restore runs in one PostgreSQL transaction and aborts on the first restore error.
- It creates an encrypted custom-format backup artifact before attempting a restore.
- It does not enable logical replication or change the Neon project configuration.

**Do not run the `cutover` target until the application has been put into maintenance/read-only mode and writes are confirmed stopped.**

## GitHub configuration

Create a GitHub Actions environment named `production-migration`. Configure required reviewers / deployment protection rules for this environment. Add these environment secrets:

| Name | Value |
|---|---|
| `SOURCE_DATABASE_URL` | Prisma Postgres **direct** connection string for the live source. Do not use Accelerate or a pooled URL. |
| `NEON_STAGING_DATABASE_URL` | Neon direct/unpooled connection string for a dedicated empty staging branch database. |
| `NEON_CUTOVER_DATABASE_URL` | Neon direct/unpooled connection string for the currently empty `production` branch database. |

Set this repository variable:

| Name | Value |
|---|---|
| `BACKUP_AGE_RECIPIENT` | The public age recipient generated for the encrypted backup key. |

Generate an age key pair on a trusted machine:

```sh
age-keygen -o logistic-hub-backup-identity.txt
```

The command prints the public recipient. Put that recipient in `BACKUP_AGE_RECIPIENT`. Keep the private identity file offline in approved secure backup storage. Do not commit it or upload it to GitHub. The encrypted workflow artifact can only be decrypted with the matching private identity:

```sh
age --decrypt -i logistic-hub-backup-identity.txt \
  -o logistic-hub-production.dump \
  logistic-hub-production.dump.age
```

The workflow retains encrypted artifacts for 30 days. Copy each required encrypted artifact to the organization's approved long-term backup storage before expiry. The workflow intentionally does not upload plaintext database dumps.

## Neon branch preparation

The Neon `production` branch is the intended final destination and must remain empty until the final frozen-write restore.

Before the staging rehearsal, create a separate Neon branch named `migration-staging` from the still-empty `production` branch. Do this before restoring any data to `production`. Use the direct/unpooled connection string for that staging branch as `NEON_STAGING_DATABASE_URL`.

Keep `NEON_CUTOVER_DATABASE_URL` pointed at the empty `production` branch. Do not point the staging secret at the production branch.

## Run the staging rehearsal

1. Ensure all three GitHub environment secrets and the age recipient variable are configured.
2. Open **Actions → Logistic Hub production database migration → Run workflow**.
3. Choose `target=staging`.
4. Set `restore_to_neon=true`.
5. Leave `source_writes_frozen=false`.
6. Run the workflow and wait for completion.

The workflow takes one consistent `pg_dump` custom-format snapshot, encrypts that exact dump, uploads the encrypted artifact, and restores that same snapshot to the empty staging branch. It compares schema objects (columns, enums, constraints, indexes, views, triggers, routines, extensions, sequence definitions, and row-security policies). It deliberately does not compare row counts in staging because production writes may continue while the rehearsal is running.

A staging restore is not the final production migration and does not authorize a cutover.

## Final production copy

The final target is the empty Neon `production` branch. The final restore is a separate manual run and requires all of the following:

1. Schedule a maintenance window.
2. Put every API, worker, scheduled job, webhook consumer, and other writer into maintenance/read-only mode. Stop or drain background jobs that can write to the database.
3. Verify that writes have stopped. Do not rely only on the frontend maintenance page.
4. Keep writes frozen for the entire final dump, restore, and verification.
5. Run the workflow with:
   - `target=cutover`
   - `restore_to_neon=true`
   - `source_writes_frozen=true`
   - `confirm_production_restore=RESTORE-PRODUCTION-CUTOVER`
6. Confirm the encrypted backup artifact was uploaded.
7. Confirm the restore and verifier both pass. The final verifier compares schema objects, exact table row counts, and sequence values.
8. Run application smoke tests against Neon using a controlled deployment or isolated test configuration.
9. Only after explicit release approval, update production application and worker database configuration to the Neon connection string, then resume writes.
10. Monitor errors, latency, payment/ledger invariants, booking flows, and worker queues.

The workflow does **not** switch the production application. That is a separate deployment action after verification.

## Rollback

Keep the Prisma Postgres database intact and do not allow writes to resume on both databases.

If application smoke tests fail before Neon accepts production writes, point the application back to Prisma and resume writes there.

If Neon has already accepted production writes, do not simply switch back to Prisma: that would discard transactions committed on Neon. Freeze writes again and reconcile/replay the Neon-side delta before rollback. Treat financial records, bookings, custody events, and outbox jobs as critical data during reconciliation.

## What the workflow does not verify

The verifier compares database schema objects and, on the frozen cutover run, exact table row counts and sequence values. It does not prove application-level business correctness, role/grant equivalence, external storage availability, network allowlists, provider webhook delivery, or end-to-end production behavior. Those require separate application and operational acceptance tests.

## Current source inventory

The Prisma read-only schema introspection returned 101 tables including `_prisma_migrations`, 1,402 columns, 272 foreign-key columns, 102 primary-key columns, and 102 user-defined-type columns. The Prisma SQL query endpoint previously returned `Database not found`; the GitHub workflow therefore uses the approved direct source connection string and fails closed if it cannot connect.

No automated Prisma backup was listed during the initial inspection. The first workflow run must produce and preserve a verified encrypted backup before any production cutover is considered.
