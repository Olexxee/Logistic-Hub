# ADM-10D — Reasoned hub administration mutations

## Scope

All Admin hub write operations in this slice—hub registration, profile edits, lifecycle transitions, operator-verification decisions and public-service configuration—require a reason of 5–1000 trimmed characters.

## Contract changes

- `POST /api/v1/hub-points/admin`: request must include `reason` alongside the required service zone, name, address and coordinates.
- `PATCH /api/v1/hub-points/admin/:hubPointId`: request must include `reason` alongside at least one editable hub field.
- `PATCH /api/v1/hub-points/admin/:hubPointId/status`: request must include `status` and `reason`.
- `PATCH /api/v1/hub-points/admin/:hubPointId/operator-verification`: request must include `verificationStatus` and `reason`; optional `notes` remain distinct supporting review notes.
- `PUT /api/v1/hub-points/admin/:hubPointId/public-service`: request must include `reason` alongside the public-service capability flags.

The reason is not persisted as a hub profile field. It is written to the existing operational audit event in the same serializable transaction as the mutation.

## Security and integrity

- Strict Zod schemas reject missing or short reasons.
- The service removes the reason from hub creation, profile update and public-service configuration data before calling Prisma.
- Hub creation, profile, lifecycle, operator-verification and public-service audit events persist the reason in the same serializable transaction as the mutation.
- Hub registration and subsequent coordinate/service-zone changes validate the selected zone boundary and reject missing/invalid boundaries or resulting coordinates outside the selected zone before writing.
- Operator verification no longer overloads optional notes as the audit reason.
- Activation also requires at least one non-empty operating time window across the seven-day schedule; empty individual days remain valid closed days.
- Existing lifecycle readiness, transition and open-operations guards are unchanged. This coordinate check validates the selected service-zone polygon; it does not replace the parcel booking resolver’s canonical State/LGA consistency checks.
- OpenAPI request schemas now require the same reason fields for all five write paths.
- No schema migration is required.

## Verification

Service and validator regression tests cover missing reasons, audit persistence, and ensuring reasons are not sent as hub or public-service model fields. Automated execution was not available in this environment; the tests are not claimed as passing. API/OpenAPI validation and backend runtime verification remain outstanding.
