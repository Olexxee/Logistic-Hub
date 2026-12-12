# GEO-BOUNDARY-01 — Revision integrity and attestation report caching

## Purpose

Make `AdministrativeBoundaryDataset.verificationRevision` the single monotonic concurrency token for every mutation that can change a Nigerian boundary attestation report. Reduce repeat report latency without accepting a stale attestation.

## Revision contract

The revision is authoritative; `updatedAt` remains ordinary record metadata and is not a concurrency token.

| Mutation path | Revision behavior |
| --- | --- |
| Boundary source import (`scripts/import-nigeria-boundaries.js`) | Existing dataset update increments revision and resets prior attestation in the same transaction as feature replacement. Initial dataset creation starts at its default revision; its initial features become visible atomically with that creation. |
| Pending crosswalk import (`scripts/apply-nigeria-pending-crosswalk.js`) | Compares the captured revision and increments once in the transaction that writes the mapping rows. |
| Human mapping review (`nigeria-boundary-mapping-review.service.js`) | Compares the captured revision and increments once in the mapping/audit transaction. |
| Provisional/reviewed operational scope enable or disable (`nigeria-provisional-operational-scope.service.js`) | Compares the captured revision and increments once in the scope/mapping/audit transaction. |
| Human dataset attestation (API and `scripts/attest-nigeria-boundary-dataset.js`) | Compares the captured revision and increments on the transition to VERIFIED. |

All report-relevant mutations must follow this contract. New scripts or services that write source features, mappings, or verification status must advance the dataset revision in the same transaction. The database triggers on source-feature and mapping tables also increment the revision and invalidate attestation. Runtime services therefore claim the captured revision before their writes; they must not compare against that old revision after trigger-backed writes have advanced it. Do not add `updatedAt` to the compare-and-swap predicate.

## Report computation cache

- The pinned source release is read and integrity-checked once per server process. If loading or validation fails, the rejected promise is cleared so a later request can retry.
- The computed report is cached per Prisma client and keyed by dataset ID, source version, verification revision, verification status, and the canonical Nigeria geography snapshot digest.
- Dataset revision changes invalidate the report cache for imports, mapping decisions, scope operations, and attestation.
- Canonical State/LGA changes invalidate the cache through the canonical snapshot digest, even when the dataset revision is unchanged.
- The first report after a cache miss still performs the complete feature, mapping, geometry, containment, and digest checks. Repeated report requests skip that expensive build while both revision and canonical snapshot digest remain unchanged. Provisional scope enablement batches any missing mapping inserts with `createMany`, then reloads and verifies all 30 LGA mappings before writing the scope. Existing pending mappings are not rewritten.
- The attestation action does not trust the report cache. It recomputes the full report before the transaction and again inside the serializable transaction, then performs a revision/status compare-and-swap. The cache is a read-performance optimization, not an attestation shortcut.

## Safety boundaries

- This work does not approve any identity mapping, attest GRID3 as a legal boundary source, or certify administrative boundaries.
- It does not create an operational scope, change service-zone geometry, assign service-zone LGAs, enable availability, or activate a service zone.
- Existing Delyx and Emerson configuration and geometry remain untouched.
- Do not rerun the 811-row crosswalk import as part of this phase.

## Validation

Run the focused suites:

```powershell
node --test test/nigeria-boundary-attestation-service.test.js
node --test test/nigeria-boundary-mapping-review.service.test.js
node --test test/nigeria-provisional-operational-scope.service.test.js
node --test test/nigeria-boundary-attestation.test.js
```

Then run the repository's full backend test and validation commands used by CI. Verify all required CI workflows on the exact PR head before merge.
