# Deferred local test defect register

**Recorded:** 20 November 2026  
**Source:** Full backend test output supplied during the Logistic Hub development session.  
**Observed result:** 820 passed, 18 failed, 17 skipped.  
**Status:** Defects are tracked by phase. They are not considered fixed until the relevant targeted tests pass against the final branch.

This register prevents the team from weakening tests or changing unrelated modules merely to obtain a green suite. Fix a defect when its owning module is next changed, unless it blocks a release or creates an immediate safety, financial, security, or data-integrity risk.

## Recorded failures

| Count | Area | Recorded issue | Planned handling |
|---:|---|---|---|
| 7 | Hub-assisted customer quotes | Existing fixtures use historical category values such as `DOCUMENT`, `BOX`, and `GENERAL`, while the new category registry accepts only canonical IDs. The compatibility boundary between new submissions and existing persisted packages needs review. | During the next hub-assisted quote/assessment phase. Preserve legacy persisted values where required; do not broaden new-category acceptance. |
| 1 | Delivery-leg dispatch | One dispatch test failed in the supplied run. The exact root cause has not yet been verified from the complete assertion/stack trace. | Reopen when dispatch or fixed-payout execution is next changed; inspect the exact failure before assigning a cause. |
| 1 | Operational basics | A test mock references an undefined Prisma model. | Update the mock to match the current Prisma client contract when the affected operational-basics test/module is next touched. |
| 1 | Partner pricing | Unsupported package-category rejection is not enforced as expected. | During the next partner-pricing change; use the shared canonical registry for new rate configuration while preserving historical records. |
| 6 | Driver payout assessment | Historical category values used by existing payout assessment fixtures are rejected by the new category registry. | During the next payout-assessment change; distinguish persisted historical facts from new input validation. |
| 1 | Platform route-pricing validator | The route-rate validator accepted `food`, despite the category policy. | Addressed in the route-pricing activation-alignment branch by validating against the shared canonical category registry. Targeted test execution is still pending. |
| 1 | Service-zone readiness | The local test reported the expected `affectsCurrentService` value as undefined. The exact local source/test mismatch still needs reproduction. The current mainline implementation also requires review because warning findings must not become booking blockers. | During the next geography/readiness phase. Verify response DTO and ensure WARNING findings never block booking readiness. |

**Total: 18 failures.**

## Rules for closure

1. Do not change historical persisted category values or snapshots as a shortcut.
2. Do not make legacy values valid for new bookings or new tariffs merely to satisfy old fixtures.
3. A defect is closed only after its targeted regression test passes on the branch that contains the fix.
4. Re-run the full suite at the agreed milestone checkpoint; CI is not run for every PR.
5. Update this register with the PR/commit and test evidence when each item is resolved.
