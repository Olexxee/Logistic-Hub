# ADM-10E — Reasoned Admin hub registration

## Scope

Direct Admin hub registration now requires a mandatory audit reason of 5–1000 trimmed characters.

## Contract

`POST /api/v1/hub-points/admin` requires:
- `serviceZoneId`, `name`, `address`, `latitude`, `longitude`
- `reason` (5–1000 trimmed characters)

An optional `partnerId` must refer to an existing active, verified transport partner. Omit it for a platform-operated hub.

New hubs remain `PENDING`. Registration does not activate a hub, create a partner membership, or bypass operator, capacity, opening-hours, geography or service-availability readiness checks.

## Integrity

- The validator rejects missing, short and overlong reasons.
- The service removes `reason` from the Prisma hub-create payload.
- The reason is written to the `HUB_POINT_CREATED` operational audit event in the same serializable transaction as the hub insert.
- A failure to write the audit event rolls back hub creation with the transaction.
- OpenAPI request requirements match runtime validation.

## Verification

Regression tests cover required/meaningful reason validation, audit persistence, and exclusion of the reason from the hub database row. Test execution and API/OpenAPI validation remain outstanding; no passing result is claimed.
