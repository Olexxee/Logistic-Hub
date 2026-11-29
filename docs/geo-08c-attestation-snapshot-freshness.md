# GEO-08C — Attested canonical-snapshot freshness enforcement

## Finding

GEO-08B's attestation report included a digest of the canonical Nigerian State/LGA identity snapshot. The attestation transition persisted the overall report digest, but the runtime administrative resolver only checked that the dataset was marked VERIFIED and that a report checksum existed. It did not compare the current canonical geography with the canonical snapshot that had actually been reviewed.

That left a stale-attestation gap: a later canonical State/LGA identity change could leave the old dataset marked VERIFIED while the resolver continued to consume its mappings.

## Change

- Persist the canonical geography snapshot digest separately on the attested dataset as `verificationCanonicalSnapshotDigest`.
- Write it in the same Serializable transaction as the VERIFIED status and immutable audit event.
- Recompute the canonical snapshot digest from the current Nigerian State/LGA records whenever the shared administrative resolver prepares a verified snapshot.
- Reject the resolver snapshot when the digest is absent or differs from the attested digest; shared geographic resolution returns the explicit `ADMIN_BOUNDARY_STALE` failure code.
- Keep the digest independent of operational State activation; activating/deactivating a State does not invalidate its administrative identity snapshot.
- Keep service-zone boundaries, service availability, route pricing and booking behavior otherwise unchanged.

## Compatibility and safety

The new column is nullable to allow a non-destructive schema migration. Any previously VERIFIED dataset without the digest fails closed in the runtime resolver until it is brought through a controlled re-attestation/supersession path. Do not backfill the value from the current database: doing so would falsely claim that the current snapshot was the one originally reviewed.

No production records are rewritten by the migration. No service zone is activated or modified.

## Verification

Run the focused resolver and attestation tests, Prisma validation, API contract validation and the full backend suite. The stale-snapshot test must prove that changing a canonical State or LGA field after attestation prevents coordinate resolution.
