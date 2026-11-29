# Backend validation repair — partner membership and hub-point contracts

## Scope

This phase repairs three confirmed validation defects without changing production service behavior or relaxing authorization and audit policy.

## Changes

- Added a deterministic module-level test timestamp to the partner-execution service tests. The ADMIN and PLATFORM_OWNER membership-prohibition tests now use a defined TEST_NOW fixture.
- Updated hub public-service schema test payloads to include the required mutation reason. The schema's reason requirement remains mandatory.
- Replaced two non-conforming inline OpenAPI 409 response objects with the shared #/components/responses/Conflict component. Endpoint-specific eligibility rules remain described by the operation and enforced by the service.

## Invariants preserved

- Global platform administrators cannot be partner members.
- Conflicting legacy memberships may only be deactivated through the existing reasoned, audited remediation path.
- Hub public-service mutations continue to require a reason.
- No runtime service, database schema, authorization policy, or API behavior was changed.

## Verification

Run from the backend repository using Node 22:

```powershell
node --test src/modules/partner-execution/partner-execution.service.test.js test/hub-points-schemas.test.js
npm run api:validate
npm run db:validate
npm test
```

The API validator includes the mounted-route/OpenAPI parity check after Swagger schema validation succeeds. Record actual output before treating this phase as verified. GitHub Actions is unavailable due the repository billing restriction; Vercel frontend build logs do not validate this backend.