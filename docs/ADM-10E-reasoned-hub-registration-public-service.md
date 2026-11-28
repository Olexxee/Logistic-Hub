# ADM-10E — Reasoned hub registration and public-service configuration

## Scope

This slice extends the reason requirement to the two remaining direct Admin hub mutations that were outside ADM-10D:

- `POST /api/v1/hub-points/admin` — register a pending platform-operated or partner-owned hub.
- `PUT /api/v1/hub-points/admin/:hubPointId/public-service` — configure customer-facing parcel hub discovery, drop-off and collection behavior.

## Contract

Both requests require a trimmed `reason` between 5 and 1000 characters.

Hub registration still requires service zone, name, address and coordinates. Partner ownership remains optional and, when supplied, the partner must already be active and verified. Newly registered hubs remain `PENDING`; this change does not bypass manager, operator-verification, opening-hours, capacity or service-zone readiness.

Public-service configuration remains explicit opt-in. A discoverable hub must offer drop-off, collection or both. Public discoverability does not activate the hub or override booking-time serviceability.

## Audit and data integrity

- The reason is written to the operational audit event in the same Serializable transaction as the mutation.
- The reason is removed before Prisma hub creation and excluded from public-service upsert data.
- The audit event records actor, entity, action, reason and before/after state.
- No Prisma schema or migration changes are required.
- Existing lifecycle and serviceability gates are unchanged.

## Verification

Regression tests cover schema rejection when reasons are missing, audit reason persistence, actor attribution, and ensuring the reason is not persisted as a hub or public-service field. Tests and validators have not been executed in this environment and are not claimed as passing.

## Dependency

This branch is stacked on backend PR #343 (`feat/hub-admin-reasoned-mutations`), which establishes reasoned profile edits, lifecycle transitions and operator-verification decisions. Merge order must preserve that dependency. Frontend creation and public-service controls must not ship against `main` until both backend slices are merged and validated.