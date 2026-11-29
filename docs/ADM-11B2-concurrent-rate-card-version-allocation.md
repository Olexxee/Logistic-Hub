# ADM-11B2 — Concurrent commercial rate-card version allocation

## Source audit

The database already has unique indexes on:
- `partner_rate_cards(agreementId, version)`
- `partner_hub_service_rate_cards(agreementId, version)`

The Admin parcel-rate-card service and hub-service tariff service both allocated versions by reading the latest version and adding one. A unique index prevents duplicate persisted versions, but by itself does not serialize allocation or provide a predictable retry path.

Beneficiary identity revision allocation already locks the owning `transport_partners` row before reading the latest revision. It is not changed in this slice. Agreement approval revisions are created as version 1 on the single DRAFT-to-ACTIVE transition; there is no MAX+1 agreement revision allocator in the audited code.

## Change

Both rate-card creation paths now acquire a PostgreSQL `FOR UPDATE` lock on the owning `partner_agreements` row before reading the latest card version. The lock is held for the existing Serializable transaction through card creation and its audit event. Concurrent requests for the same agreement therefore serialize on the same parent row; requests for different agreements remain independent.

Existing unique indexes remain mandatory as the final database integrity barrier. No new migration is required because the constraints already exist.

## Regression coverage

Added service tests assert that each creation path acquires the parent lock before reading the latest version, creates the next version, and writes the audit event in the same transaction.

These unit tests prove call ordering, not actual PostgreSQL lock behavior. A concurrent PostgreSQL integration test is still required to prove two simultaneous requests produce distinct sequential versions and both audit events commit.

## Verification

No tests, Prisma validation, API validation or PostgreSQL concurrency test have been executed in this environment. Required focused tests:

```powershell
node --test test/partner-pricing-admin.service.test.js test/hub-service-tariffs.service.test.js
```

Then run `npm test`, `npm run db:validate`, `npm run api:validate`, and the opt-in PostgreSQL integration suite with `RUN_POSTGRES_INTEGRITY_TESTS=true` against a disposable test database.

## Scope

No schema or migration changes, frontend changes, production data mutation, or deployment.
