# ADM-10C — Platform administrator / partner identity separation

## Adopted policy

A user account with global role `ADMIN` or `PLATFORM_OWNER` must not hold an active `TransportPartnerMember` membership, regardless of partner role (`OWNER`, `OPERATIONS`, or `DISPATCHER`) and regardless of which administrator performs the assignment.

There are no exceptions through another administrator's approval. People who need both platform administration and partner operations must use separate accounts with separate authentication identities and audit histories.

## Enforcement implemented in this slice

- Partner member creation and reactivation reject a target account whose global role is `ADMIN` or `PLATFORM_OWNER`.
- Membership role changes and activation are rejected for a platform administrator target.
- An existing conflicting active membership can be deactivated for remediation, including when it is the partner's last OWNER or the partner is CLOSED. The deactivation is still audited with a reason.
- Existing platform administrator memberships cannot authorize partner assignment actions.
- Partner assignment queues and partner settlement self-service exclude `ADMIN` under the current Prisma enum. The future `PLATFORM_OWNER` enum addition must extend these predicates.
- Partner public-listing request/withdrawal operations exclude `ADMIN` under the current Prisma enum. The future `PLATFORM_OWNER` enum addition must extend these predicates.
- Active OWNER eligibility counts exclude platform administrator roles.
- Hub application submission rejects platform administrator applicants.
- Hub application approval rechecks the applicant's current global role before creating the hub and HubPointOperator manager membership. This prevents a role change after application submission from bypassing the policy.
- Existing self-management protection remains in place: an administrator cannot create or change their own partner membership.

## Role model note

The current Prisma `UserRole` enum contains `ADMIN` but does not yet contain `PLATFORM_OWNER`. Runtime service guards recognize both literal role values. Prisma query predicates currently exclude `ADMIN` only because passing the not-yet-defined `PLATFORM_OWNER` enum value to the generated Prisma client would fail validation. When `PLATFORM_OWNER` is added to the enum, expand every database exclusion predicate to include it in the same change. This slice does not implement PLATFORM_OWNER authentication, governance permissions, or owner lifecycle.

## Existing-record audit

Run this read-only query before rollout and resolve every returned record through an audited deactivation process. It intentionally includes inactive rows so historical associations are visible.

```sql
SELECT
  u.id AS user_id,
  u.full_name,
  u.email,
  u.role AS global_role,
  m.id AS membership_id,
  m.partner_id,
  p.display_name AS partner_name,
  m.role AS partner_role,
  m.is_active,
  m.created_at,
  m.updated_at
FROM users u
JOIN transport_partner_members m ON m.user_id = u.id
JOIN transport_partners p ON p.id = m.partner_id
WHERE u.role::text IN ('ADMIN', 'PLATFORM_OWNER')
ORDER BY u.role, u.id, p.display_name;
```

Do not automatically delete rows. Deactivate active conflicts with a documented reason, preserve audit history, and verify that the partner's operational readiness reflects any loss of its final eligible OWNER.

## Enforcement audit

The current implementation is distributed across these backend boundaries:

- `partner-execution.service.js`: `addMember` rejects privileged target accounts before upsert; `setMemberStatus` rejects activation or role changes for privileged targets while permitting reasoned deactivation of legacy conflicts; `requirePartnerMembership` rejects privileged accounts when using partner execution.
- `partner-execution.repository.js`: partner membership context excludes the currently supported `ADMIN` role.
- `partner-settlement.service.js`: partner payable self-service excludes the currently supported `ADMIN` role.
- `customer-transport-partners.service.js`: partner public-listing request and withdrawal require an OWNER membership whose user is not `ADMIN`.
- `hub-applications.service.js`: submission checks the applicant's current role; approval rechecks the applicant's current role before creating the hub and hub-operator membership.

## Verification coverage added

This follow-up adds direct service regression tests for:

- A different administrator attempting to add an `ADMIN` or `PLATFORM_OWNER` target as partner `OWNER`.
- Attempted activation of an existing privileged account's membership.
- Reasoned deactivation of a legacy privileged membership, including when its partner is CLOSED.
- No membership or audit write on rejected assignment/activation.

Existing hub-application tests cover `ADMIN` submission rejection and role revalidation at approval. Existing self-review and self-management tests remain in place.

The `PLATFORM_OWNER` service tests exercise the explicit guard branch using a mocked role value. They do not prove that `PLATFORM_OWNER` can be persisted: the Prisma `UserRole` enum still does not contain that value.

## Verification status and limitations

Automated tests, Prisma validation, and OpenAPI/route validation have not been executed in this environment. GitHub Actions CI is unavailable due the repository billing restriction, and Vercel build logs do not validate backend behavior.

The new tests are coverage, not passing execution evidence. Before merge, perform source review and obtain backend-capable test/validation evidence when an execution environment becomes available.

This slice does not implement the future PLATFORM_OWNER role, general maker-checker for all partner commercial actions, or a bulk cleanup/migration of existing records. No schema migration is included.

## Deferred persisted-role rollout checklist

The current production database can represent `ADMIN` but not `PLATFORM_OWNER`. Do not claim the full two-role invariant is production-enforced until ADM-01 adds the role through its separately approved governance design and the following query predicates are updated in the same schema/runtime release:

| Boundary | Current predicate | Required persisted-role behavior |
|---|---|---|
| `partner-execution.service.js` — eligible OWNER counts in member add/status transitions | Excludes `ADMIN` only | Exclude both global platform roles from owner eligibility |
| `partner-execution.repository.js` — partner assignment membership lookup | Excludes `ADMIN` only | Exclude both global platform roles |
| `partner-settlement.service.js` — partner payable self-service | Excludes `ADMIN` only | Exclude both global platform roles |
| `customer-transport-partners.service.js` — public listing request and withdrawal | Excludes `ADMIN` only | Exclude both global platform roles |

The service-level `isPlatformAdministratorRole()` guard in partner execution and the hub-application submit/approve checks already compare both literal role names. Those guards are necessary but do not replace the database predicates: list and self-service paths can otherwise still return or authorize memberships without invoking the guarded execution methods.

Before enabling persisted `PLATFORM_OWNER`, add regression tests for each listed query boundary and for owner-count calculations, run the full backend suite, `npm run db:validate`, and `npm run api:validate`, then run the read-only existing-membership SQL against production and review the result before any controlled deactivation. No automatic cleanup is permitted.