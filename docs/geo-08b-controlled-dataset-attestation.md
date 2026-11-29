# GEO-08B — Controlled Nigerian boundary-dataset attestation

## Purpose

Expose the existing read-only attestation report and the human approval transition through the authenticated Admin geography API. The API reads the pinned GRID3 source release from the deployed repository and verifies its source hashes before comparing it with persisted features, approved identity mappings and canonical Nigerian geography.

## Endpoints

- `GET /api/v1/geography/admin/boundary-datasets/nigeria/attestation-report`
- `POST /api/v1/geography/admin/boundary-datasets/nigeria/attest`

Both endpoints require an authenticated, active `ADMIN` account. The attestation service rechecks the actor's role and status inside the Serializable transaction.

The report endpoint is read-only. It returns the complete report, a stable SHA-256 digest that excludes the generated timestamp, and whether the current pending dataset is eligible for human attestation.

The attestation endpoint requires the exact report digest returned by the report endpoint. It recomputes the report inside a Serializable transaction and refuses approval if the digest, dataset revision, mapping snapshot, canonical geography snapshot or verification status has changed.

## Invariants

- Only the pinned `GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES` source release is eligible.
- Source files must match their manifest SHA-256 hashes and pass the existing import-structure checks.
- The report must have outcome `READY_FOR_HUMAN_ATTESTATION`; any finding blocks approval.
- The dataset must still be `PENDING`.
- The reviewer must be an active `ADMIN`; route middleware is not the only authorization check.
- The report digest is recomputed inside the transaction. The dataset update also uses a conditional revision/timestamp/status predicate. The canonical State/LGA snapshot digest is persisted separately and rechecked by the runtime resolver; see GEO-08C.
- Dataset status mutation and immutable operational audit event commit together.
- Attestation does not certify legal boundaries, prove full polygon topology, change canonical State/LGA records, approve identity mappings, activate service zones, create service availability, or change pricing.
- Existing verified releases cannot be re-attested through this endpoint. A separate invalidation/supersession workflow is required for any future correction.

## Verification

```powershell
node --test test/nigeria-boundary-attestation.test.js
npm run db:validate
npm run api:validate
npm test
```
