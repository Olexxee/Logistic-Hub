# ADM-10A — Hub application reviewer separation

## Status

Implementation slice prepared for review. Automated execution has not yet been run in this environment.

## Security invariant

The authenticated applicant identified by `HubApplication.applicantUserId` must not approve or reject that same application. The invariant is enforced in the backend service, not the Admin frontend.

The check occurs immediately after loading the application and before:
- approval replay handling;
- hub-point creation;
- hub-manager membership creation;
- application status/reviewer mutation; and
- audit-event creation.

The same rule applies to rejection. This avoids allowing an applicant to influence their own application outcome by choosing either decision.

## API behavior

Both review endpoints return HTTP 409 with code `HUB_APPLICATION_SELF_REVIEW_PROHIBITED` and a stable, non-sensitive explanation when the applicant attempts to review their own application.

The rule also blocks an applicant from using the approval endpoint to retrieve an already-approved application through the replay response. A different Admin reviewer can still safely retrieve the replay result.

## Regression coverage

Added service tests assert:
1. self-approval is blocked without hub, manager, application or audit writes;
2. self-rejection is blocked without application or audit writes; and
3. self-review remains blocked on an already-approved replay.

Existing successful approval by a distinct Admin remains covered.

## Adopted platform/partner identity separation policy

An account with global role `ADMIN` or `PLATFORM_OWNER` must not hold an active transport-partner membership. There are no exceptions through another administrator's approval.

Enforcement is applied at both partner membership mutation and hub application boundaries:
- partner membership creation/reactivation rejects platform administrator targets;
- an existing conflicting membership may be deactivated for remediation, but cannot be retained, reactivated or role-changed;
- hub application submission rejects platform administrator applicants;
- hub application approval rechecks the applicant's current role before creating a hub or HubPointOperator manager membership, preventing role changes after submission from bypassing the policy.

The `PLATFORM_OWNER` role is not currently present in the Prisma `UserRole` enum. The guard recognizes the future role value now, but introducing the role still requires its own schema/authentication/authorization design. Existing conflicting memberships must be inventoried and resolved through audited deactivation; no bulk destructive cleanup is included in this slice.

## Explicitly not solved in ADM-10A

- Whether an ADMIN account may hold a partner `OWNER` membership when assigned by a different administrator. PR #342 now prevents an Admin from assigning or changing their own partner membership, but it does not prohibit cross-Admin assignment of an ADMIN account as partner OWNER.
- Maker-checker for all hub lifecycle and commercial actions.
- Full mounted `src/app.js` end-to-end adversarial sequence.
- Concurrent approval/rejection race behavior.

These remain separate authorization/policy and test gates. This patch must not be described as solving all hub governance risks.

## Verification required

Run on the PR branch with Node 22:

```powershell
node --test test/hub-applications.service.test.js test/hub-applications.routes.test.js
npm test
npm run db:validate
npm run api:validate
```

Do not merge until focused tests, full suite and validators are green, and the remaining Admin partner-OWNER policy is explicitly resolved.
