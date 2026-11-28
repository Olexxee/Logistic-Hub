# ADM-10D — Reasoned hub administration mutations

## Scope

The Admin hub profile, operator-verification and lifecycle mutation endpoints now require a reason of 5–1000 trimmed characters.

## Contract changes

- `PATCH /api/v1/hub-points/admin/:hubPointId`: request must include `reason` alongside at least one editable hub field.
- `PATCH /api/v1/hub-points/admin/:hubPointId/status`: request must include `status` and `reason`.
- `PATCH /api/v1/hub-points/admin/:hubPointId/operator-verification`: request must include `verificationStatus` and `reason`; optional `notes` remain distinct supporting review notes.

The reason is not persisted as a hub profile field. It is written to the existing operational audit event in the same serializable transaction as the mutation.

## Security and integrity

- Strict Zod schemas reject missing or short reasons.
- The service removes the reason from profile update data before calling Prisma.
- Operator verification no longer overloads optional notes as the audit reason.
- Existing lifecycle readiness, transition and open-operations guards are unchanged.
- OpenAPI request schemas now require the same reason fields.
- No schema migration is required.

## Verification

Service and validator regression tests were added. Automated execution was not available in this environment; the tests are not claimed as passing. API/OpenAPI validation and backend runtime verification remain outstanding.
