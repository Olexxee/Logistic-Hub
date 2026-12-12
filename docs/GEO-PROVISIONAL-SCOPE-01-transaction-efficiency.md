# GEO-PROVISIONAL-SCOPE-01 — Osun scope transaction efficiency

## Problem

The provisional Osun operational-scope enablement ran inside a Prisma interactive transaction with a 30-second timeout. Its 30-LGA validation path performed per-LGA conflict reads, existing-mapping reads, and upserts. Against remote PostgreSQL, the repeated reads exhausted the transaction lifetime and surfaced as Prisma P2028.

## Changes

- Batch-load canonical-target conflicts for the 30 expected LGAs.
- Batch-load existing source-feature mappings for the same 30 LGAs.
- Preserve per-LGA identity, pending-review, and target-conflict checks before each upsert.
- Keep mapping writes, operational-scope upsert, dataset revision compare-and-increment, and audit event in the same Serializable transaction.
- Set a 10-second transaction acquisition wait and a 60-second execution timeout as a bounded allowance after reducing round-trips.
- Add service-test assertions for the two batch reads and transaction settings.

## Safety boundaries

This change does not import or rewrite the 811-row crosswalk, approve any mapping, attest the nationwide dataset, alter service zones, change availability or tariffs, or activate Delyx/Emerson. The operational scope remains Osun-only and the State/LGA mappings remain PENDING.

## Verification

Run the focused service tests and the complete backend regression suite. Then verify all required GitHub Actions workflows on the exact PR head SHA before merging. No production migration or database write is part of this code change.
