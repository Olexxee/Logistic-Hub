# Canonical corridor resolver — Phase 2B

**Status:** Implemented on `reconcile/canonical-pricing-on-main` (PR #465); CI validation passed 2026-12-23.  
**Scope:** shared geographic resolution service, endpoint serviceability checks, corridor policy versioning and focused tests.  
**Explicitly out of scope:** pricing adapters, tariff schema, quote lifecycle integration, readiness aggregation, frontend controls, production migration or data changes.

## 1. Public service contract

Import `resolveGeographicCorridor` from:

`src/modules/geographic-corridors/geographic-corridor-resolver.service.js`

Call it only with the Prisma transaction client already governing the quote/booking operation:

```js
const geographicResolution = await resolveGeographicCorridor({
  tx,
  serviceType: "PARCEL_DELIVERY",
  originStateId,
  originLgaId,
  destinationStateId,
  destinationLgaId,
  now,
});
```

The caller supplies canonical IDs from persisted booking endpoint identity. The resolver does not geocode addresses, infer LGAs from coordinates, choose service zones, inspect free-text addresses or create canonical endpoints.

The supplied `now` must be a valid Date created once by the caller inside the transaction boundary. This ensures service availability and corridor effective windows use the same assessment instant as pricing and quote expiry when adapters are added.

## 2. Serviceability preconditions

For each endpoint, the resolver requires:

1. The supplied State exists, is active, and its Country is active.
2. The supplied LGA exists and belongs to that State.
3. At least one `ServiceZoneLga` membership exists for that LGA and State where:
   - parent `ServiceZone.isActive=true`;
   - an associated `LgaServiceAvailability` exists for the requested service;
   - that availability is enabled and effective at `now`.
4. Both endpoints pass independently.

It does not use State-wide zone coverage as a substitute for explicit LGA membership and service availability. It does not inspect driver coverage, partner capacity, hub capacity, tariff existence or route execution. Those are separate dimensions.

## 3. Resolution precedence

1. Find the canonical LGA endpoints by `LGA:<lgaId>`.
2. If both exist, query the exact directed LGA → LGA corridor for the requested service.
3. If an exact corridor exists, it is authoritative:
   - disabled returns `CORRIDOR_DISABLED`;
   - not yet effective returns `CORRIDOR_NOT_YET_EFFECTIVE`;
   - expired at `endsAt <= now` returns `CORRIDOR_EXPIRED`;
   - a valid record resolves as `EXACT_LGA`.
4. An existing exact corridor that is disabled or outside its effective window blocks State fallback.
5. Only when no exact corridor record exists may a directed State → State corridor be considered.
6. State fallback requires two different States, a valid State-scoped endpoint pair, `isEnabled=true`, an effective window, and `allowsLgaFallback=true`.
7. Reverse-direction corridors are never queried as a substitute. Intra-State routes require an exact LGA corridor.

All effective windows are half-open: `startsAt <= now < endsAt`; null bounds are unbounded.

## 4. Result contract

Success returns:

- `status: RESOLVED`;
- `matchMode: EXACT_LGA | AUTHORIZED_STATE_FALLBACK`;
- requested origin and destination State/LGA IDs and the resolved endpoint IDs;
- selected corridor ID, service type, policy version, fallback flag and effective window;
- the active service-zone membership IDs that prove endpoint service availability;
- `resolvedAt` and `resolverVersion`.

Failure returns a stable status code. Current blocker codes:

| Code | Meaning |
|---|---|
| `ORIGIN_STATE_UNAVAILABLE` / `DESTINATION_STATE_UNAVAILABLE` | State missing/inactive or parent Country inactive |
| `ORIGIN_LGA_INVALID` / `DESTINATION_LGA_INVALID` | LGA missing or not a member of supplied State |
| `ORIGIN_SERVICE_UNAVAILABLE` / `DESTINATION_SERVICE_UNAVAILABLE` | No active service-zone LGA membership with effective service availability |
| `ORIGIN_ENDPOINT_IDENTITY_INVALID` / `DESTINATION_ENDPOINT_IDENTITY_INVALID` | Canonical endpoint key does not match its stored identity |
| `CORRIDOR_ENDPOINT_IDENTITY_INVALID` | Corridor endpoint relation does not match requested canonical identity |
| `CORRIDOR_UNAVAILABLE` | No exact or eligible State corridor exists |
| `CORRIDOR_DISABLED` | Selected corridor explicitly disabled |
| `CORRIDOR_NOT_YET_EFFECTIVE` | Selected corridor starts after assessment time |
| `CORRIDOR_EXPIRED` | Selected corridor end is at or before assessment time |
| `STATE_FALLBACK_NOT_AUTHORIZED` | State corridor exists but does not permit LGA fallback |
| `STATE_FALLBACK_NOT_APPLICABLE` | Intra-State request has no exact LGA corridor |

Invalid caller input (missing canonical IDs, same LGA, or invalid timestamp) throws `TypeError`; it is a programming/contract error, not an availability blocker.

## 5. Corridor policy version

The corridor schema adds `policyVersion Int @default(1)`, with a positive-value database constraint.

The migration adds the column with default 1, preserving all existing corridor records. Every actual admin change to enablement, effective window or fallback authorization increments the policy version in the same serializable transaction as the audit event. Re-submitting identical policy values does not increment the version.

The version is intended for quote snapshots and stale-quote checks in Phase 2F. This phase does not yet change quote creation or acceptance.

## 6. Files changed

- `prisma/schema.prisma`
- `prisma/migrations/20261221140000_geographic_corridor_policy_version/migration.sql`
- `src/modules/geographic-corridors/geographic-corridor-resolver.repository.js`
- `src/modules/geographic-corridors/geographic-corridor-resolver.service.js`
- `src/modules/geographic-corridors/geographic-corridor-resolver.service.test.js`
- `src/modules/geographic-corridors/geographic-corridors.admin.service.js`
- `src/modules/geographic-corridors/geographic-corridors.admin.test.js`

## 7. Test coverage

Focused tests cover:
- exact LGA precedence over an enabled State fallback;
- disabled exact corridor blocking fallback;
- half-open expiry boundary;
- explicit State fallback authorization;
- reverse direction rejection;
- endpoint service availability;
- State and Country active checks;
- same-State fallback rejection;
- invalid timestamp rejection.

Validation on PR #465 passed: backend regression suite, application topology, Prisma schema/client generation, OpenAPI validation, disposable PostgreSQL migration application, migration-history checks, and PostgreSQL/API integrity tests. The shared resolver is integrated into direct platform pricing, partner pricing, integration quotes and hub-assisted pricing in later phases.

## 8. Safety and rollout

- No canonical endpoint or corridor rows are created by the resolver.
- No legacy zone route is used as fallback.
- No tariff, rate card, payout, booking, quote, payment, payable, ledger or settlement record is read or mutated by this module.
- The migration has not been applied to production.
- The resolver is integrated by later pricing phases through their existing transaction and idempotency boundaries.
