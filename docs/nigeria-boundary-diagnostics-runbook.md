# Nigeria boundary diagnostics — GitHub Actions runbook

## Purpose

Run the existing Nigeria administrative-boundary validators against an isolated Neon snapshot and retain complete machine-readable reports. This workflow is deliberately manual. It does not approve identity mappings, attest a dataset, import or seed geography, activate service zones, or deploy the application.

## Required database boundary

Do **not** point this workflow at production. Configure the GitHub Actions repository secret:

- `NEON_DIAGNOSTICS_DATABASE_URL`: connection string for a dedicated diagnostics role on an isolated Neon snapshot branch.

The runner fails closed unless all of these checks pass:

- PostgreSQL role is exactly `nigeria_boundary_diagnostics_ro`.
- Session reports `transaction_read_only = on`.
- Role is not superuser and cannot create databases or roles, replicate, or bypass RLS.
- No inherited role grants those elevated attributes.
- The role has no INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER privilege on public relations.
- The role has no USAGE or UPDATE privilege on public sequences.
- The role cannot CREATE objects in the public schema.

The existing production connection identity is not suitable for this workflow. Do not reuse the production owner credential. Provision the least-privilege role on the isolated snapshot through an approved administrative process; do not place owner credentials in GitHub Secrets.

Before configuring the secret, record the Neon project, snapshot branch ID, database name, and endpoint hostname in the change record. Have a second person verify the endpoint belongs to the isolated branch. The workflow intentionally does not infer branch identity from a PostgreSQL hostname.

## Trigger

1. Open **Actions → Nigeria boundary read-only diagnostics**.
2. Select **Run workflow**.
3. Select the remediation branch/commit to test.
4. Enter exactly `RUN_READ_ONLY_DIAGNOSTICS` in the confirmation field.
5. Run the workflow only after verifying the secret points to the isolated snapshot.

A wrong confirmation causes the job to be skipped. A missing secret or unsafe database role fails the job before any validator runs.

## Reports

The runner executes these existing report-only programs:

- administrative boundary integrity
- topology
- hierarchy and LGA-to-State containment
- source-to-canonical identity mapping
- LGA coverage diagnostics
- attestation readiness report (without `--approve` or reviewer arguments)

Each report is retained as JSON in the workflow artifact. The summary records the commit SHA, workflow run, database identity, safety checks, per-validator exit code, outcome, counts and finding totals. Artifacts are retained for 14 days.

A non-zero validator result fails the job but does not prevent later validators from running. Review the individual JSON reports; do not interpret a zero sampled coverage-gap count as proof of a complete partition. These validators do not establish legal boundary certification.

## Explicitly out of scope

This workflow contains no mapping-review, dataset-attestation approval, import, seed, migration, zone-activation, or deployment command. Do not add those commands to this workflow. In particular, never pass `--approve` to `scripts/attest-nigeria-boundary-dataset.js`.

No production data is changed by the workflow. No production database credential is required or permitted.

## Provisioned diagnostics snapshot

The isolated snapshot and scoped diagnostics role have been provisioned:

- Neon project: `icy-shape-05124971`
- Snapshot branch: `nigeria-boundary-diagnostics` (`br-raspy-tooth-be71xfak`)
- Parent: production (`br-dark-cake-beyrkkl6`)
- Snapshot parent timestamp: `2026-11-30T05:57:50Z`
- Database: `neondb`
- Login role: `nigeria_boundary_diagnostics_ro`
- Role access: Neon `read_only`, scoped to `neondb` / `public`
- Role default: `default_transaction_read_only=on`

The role was checked for superuser, database/role creation, replication, RLS bypass, inherited elevated memberships, relation write privileges, sequence write privileges, and public-schema CREATE. These checks found no such privileges. PostgreSQL TEMP privilege remains inherited from PUBLIC; the diagnostic runner does not create temporary objects.

The snapshot is isolated from production. The workflow secret must contain the connection string for this branch and this role only. Do not use the production connection string. GitHub's connected repository integration does not expose Actions Secrets write operations, so an authorized repository administrator must add `NEON_DIAGNOSTICS_DATABASE_URL` manually under **Settings → Secrets and variables → Actions**. Do not commit the connection string or place it in PR comments.

The workflow still fails closed unless the actual connection reports `transaction_read_only=on`. The Neon SQL inspection tool's role-scoped query returned `transaction_read_only=off` even though `pg_db_role_setting` confirms the role-level default is configured as `on`. That inspection result does not establish whether a fresh application login will receive the setting. The first GitHub Actions run must confirm the actual connection behavior; if it reports `off`, the runner must stop before executing validators. Do not weaken this preflight.

No validator workflow has been run yet. No production data, mappings, attestations, or service-zone states were changed.
