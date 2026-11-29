# GEO-08A — Controlled administrative identity mapping

## Purpose

Provide an authenticated application path for reviewing a source administrative-boundary feature against a canonical State or LGA. This closes the gap between the diagnostic/adjudication reports and the persisted identity-mapping tables.

## Endpoint

`POST /api/v1/geography/admin/boundary-identity-mappings/{level}/review`

- `level` is `STATE` or `LGA`.
- Requires authenticated, active `ADMIN` account. The service rechecks role and status inside the transaction; route middleware is not the only gate.
- Request identifies the dataset and source feature by database IDs. The server derives source codes, names, parent relationships and canonical labels from persisted records.
- A corroborating dataset and feature must be supplied together and must belong to a distinct dataset release.
- Only pending datasets and structurally validated source features are reviewable. Decision evidence, spatial assessment, classification, aliases and rationale are validated by the existing `validateNigeriaCrosswalkDecision` contract. This phase does not introduce a second evidence standard.

## Approval invariants

- State mappings can target only an existing canonical State.
- LGA mappings can target only an existing canonical LGA. Its parent State is derived from the canonical LGA, never accepted from the client.
- An LGA approval requires exactly one source parent-State feature and an already approved mapping of that feature to the same canonical State.
- Canonical snapshot digest is recomputed from the live canonical State/LGA inventory in the transaction.
- A source feature can have only one mapping in a dataset; a canonical target cannot be assigned to multiple source features in that dataset.
- Final mapping decisions cannot be silently overwritten. Supersession requires a separately designed workflow.
- Dataset verification revision is conditionally incremented in the same Serializable transaction as the mapping decision. A concurrent dataset change aborts the entire operation.
- Mapping persistence and immutable operational audit event are committed together.
- Approved mappings remain in the mapping table. Rejected candidates are written to the audit log and removed from the mapping table so they do not reserve a canonical target or masquerade as an identity mapping.
- `UNRESOLVED_IDENTITY` cannot be approved. Unresolved/one-sided source features remain unpaired and visible to the existing reports; this endpoint does not fabricate a canonical target.

## Deliberate exclusions

- No bulk import or automatic approval of crosswalk candidates.
- No canonical State/LGA mutation.
- No dataset verification or attestation approval.
- No service-zone activation, route availability, pricing, booking or production database mutation.
- No PLATFORM_OWNER support is implied; the current persisted UserRole enum and existing Admin authorization contract support active ADMIN only.

## Verification

Run:

```powershell
npm run test -- test/nigeria-boundary-mapping-review.test.js
npm run db:validate
npm run api:validate
```

The test-name filter is optional; run the complete suite before merge. Confirm the route/OpenAPI parity check and inspect the audit event behavior before release.
