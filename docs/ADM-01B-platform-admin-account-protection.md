# ADM-01B — platform administrator account protection

## Scope

This slice closes a privilege-protection prerequisite in ordinary Admin user management. It does not implement the PLATFORM_OWNER role, Owner lifecycle, permission bundles, or governance endpoints.

## Finding

The Admin user-management service previously protected only accounts whose role was exactly ADMIN from peer account-status changes and bulk session revocation. The ADM-01A policy defines PLATFORM_OWNER as a distinct elevated platform identity. If that role were introduced without updating these guards, ordinary Admin user management could suspend/reactivate an Owner account or revoke its sessions outside the Owner governance process.

## Change

- Centralizes the protected platform roles as ADMIN and PLATFORM_OWNER in the Admin user-management service.
- Applies the protection to both account status mutation and bulk session revocation.
- Adds service regression tests using a mocked PLATFORM_OWNER role. These tests are forward-compatibility tests only; they do not establish that Prisma can persist or query PLATFORM_OWNER today.
- Keeps ordinary Admin routes guarded by ADMIN; PLATFORM_OWNER does not inherit operational Admin access.

## Invariants

- No administrator can use ordinary Admin user-management endpoints to suspend/reactivate or bulk-revoke sessions for a platform administrator identity.
- Self-account and self-session protections remain unchanged.
- Owner status changes and recovery must be implemented only through the separately protected governance lifecycle after step-up, Owner cardinality, and recovery policy are approved.
- No Prisma enum, migration, route guard, permission bundle, or production data change is included.

## Verification

Run with Node 22:

```powershell
node --test test/admin-users.service.test.js
npm test
npm run db:validate
npm run api:validate
```

Record actual results before merge. GitHub Actions remains unavailable because of the repository billing restriction.
