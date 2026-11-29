# ADM-11B — Independent partner-agreement approval

## Invariant
The administrator who creates a partner agreement must not activate that same agreement. Activation is a separate approval decision and must be performed by a different authenticated administrator.

## Implementation
- Agreement creation already writes `PARTNER_AGREEMENT_CREATED` with the actor in the same Serializable transaction.
- Activation now reads the immutable creation audit event inside its own Serializable transaction.
- If the creation event is missing an actor, or the actor equals the activating administrator, activation fails closed with `AGREEMENT_CREATOR_CANNOT_APPROVE`.
- The rejection occurs before agreement status update, revision creation, or approval audit write.
- A distinct administrator may proceed through the existing partner eligibility, beneficiary identity, effective-date, active-agreement and immutable revision checks.
- No schema migration is needed: creator provenance is derived from the existing immutable creation audit event, avoiding duplicated mutable creator columns.

## Legacy behavior
Agreements whose creation audit event is absent or has no actor cannot be activated automatically. They require controlled provenance remediation; do not infer creator identity or backfill an arbitrary administrator.

## Tests added
- Creator cannot activate own agreement; assert no agreement update, revision creation or approval audit.
- Different administrator can activate; assert reviewer identity is stored in immutable agreement revision and approval audit.

## Verification
Tests and validators have not been executed. Required: focused `node --test test/partner-pricing-admin.service.test.js test/partner-pricing-admin.routes.test.js`, full `npm test`, `npm run db:validate`, and `npm run api:validate`.

## Scope
No Prisma schema, migration, frontend, production data, or deployment changes.
