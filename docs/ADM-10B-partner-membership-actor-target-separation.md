# ADM-10B — Partner membership actor/target separation

## Status

Implementation slice prepared for review. Automated execution has not been run in this environment.

## Security invariant

An administrator cannot create, reactivate, change the role of, or deactivate a partner membership for their own user account through the Admin membership endpoints.

The invariant is enforced in the partner execution service, not by frontend visibility or route presentation. The add/reactivate check occurs before opening a database transaction. The update check occurs after loading the target membership and before partner lookups, owner-count checks, writes or audit emission.

## API behavior

Both membership mutation endpoints return HTTP 409 with code `PARTNER_MEMBER_SELF_MANAGEMENT_PROHIBITED` and a stable explanation when actor and target user IDs match.

The check applies regardless of requested membership role, including `OWNER`, and regardless of whether a request would otherwise be an unchanged replay. This prevents self-assignment and self-escalation through the Admin interface.

## Regression coverage

Added service and controller tests verify:

1. self-add/reactivation is rejected before a transaction starts;
2. self-role/status changes are rejected before partner lookup or writes; and
3. no membership mutation or audit event is emitted for either blocked path; and
4. both HTTP controllers translate the stable blocker into HTTP 409.

## Scope boundary

This does not decide whether an ADMIN account may be assigned partner `OWNER` by a different administrator. It does not provide maker-checker for all partner membership changes, nor does it replace the future permission-bundle authorization model. Those remain separate governance decisions.

## Verification

No test runner or CI execution was available for this change. Review the diff, then use the Vercel deployment/build evidence only for frontend changes; Vercel build success is not backend test evidence. Backend test coverage has been added but remains unexecuted until a backend-capable validation environment is available.
