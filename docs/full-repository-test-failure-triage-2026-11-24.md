# Full Repository Test Failure Triage — 2026-11-24

## Baseline

Source: full repository `npm test` output supplied on 2026-11-24.

| Result | Count |
|---|---:|
| Tests discovered | 1,210 |
| Passed | 1,163 |
| Failed | 30 |
| Skipped | 17 |
| Cancelled | 0 |
| Todo | 0 |
| Runtime | 87,164.874872 ms |

This is the baseline run. The 30 failures are grouped below by test file and failure mode. A passing focused suite does not override this full-suite result.

## Failure register

| Batch | Test file / area | Failures | Observed failure | Initial classification |
|---|---|---:|---|---|
| A | `scripts/test-staging-db-connection.js` | 1 | Script failed; underlying exception is absent from supplied log | Environment / staging diagnostic required |
| A | `scripts/test-staging-shared-prisma.js` | 1 | Script failed; underlying exception is absent from supplied log | Environment / staging diagnostic required |
| B | `src/modules/execution-readiness/execution-readiness.service.test.js` | 2 | Expected `BLOCKED`, actual `READY` when no single rate card covers every package; second assertion expected `true`, actual `undefined` for automatic executor provenance | Execution eligibility and provenance |
| C | `test/customer-hub-assisted-operational-quotes.test.js` | 7 | `assessEndToEndPartnerRates` rejects transaction client because required `pricingRule.findMany` and `partnerRate.findMany` queries are missing | Test transaction-adapter / service contract |
| D | `test/delivery-leg-dispatch.test.js` | 1 | Expected legacy `GENERAL`, actual canonical `other` | Package-category normalization expectation |
| D | `test/end-to-end-partner-rate-assessment.service.test.js` | 5 | Assessment rejects test package category `BOX` as unsupported | Package-category contract / fixture compatibility |
| D | `test/end-to-end-partner-rate-parity.test.js` | 2 | Customer/integration parity cases reject `BOX` as unsupported | Package-category contract / fixture compatibility |
| E | `test/geo03-service-zone-resolution.test.js` | 4 | `db.findVerifiedNigeriaAdministrativeBoundarySnapshot is not a function` | Booking geography repository contract / test fixture gap |
| F | `test/nigeria-crosswalk-adjudication.test.js` | 1 | Test expects `NAME_VARIANT_CLASSIFICATION_REQUIRES_ALIAS`; validator currently emits `NAME_VARIANT_CLASSIFICATION_REQUIRES_DISTINCT_ALIAS` | Validator/test finding-code drift |
| D | `test/platform-driver-payout-assessment.service.test.js` | 6 | Assessment rejects test package category `BOX` as unsupported | Package-category contract / fixture compatibility |

Total: 30 failures.

## Batch plan

### Batch A — Staging test diagnostics
- Capture the full stderr / nested error for both staging scripts.
- Separate missing environment variables, network/database availability, credentials, and Prisma connection issues.
- Do not print secrets or weaken connection validation.
- Keep these tests out of any workaround that silently skips real staging checks.

### Batch B — Execution readiness
- Preserve the invariant: a partner execution is not READY unless one eligible rate card covers every package.
- Trace why the readiness path reports READY when coverage is incomplete.
- Trace the missing automatic-executor system provenance field independently.
- Add regression assertions at the service boundary.

### Batch C — Customer quote transaction adapter
- Compare the production Prisma transaction shape with the customer quote test harness.
- Ensure the shared partner-rate assessment receives the required pricing-rule and partner-rate query delegates.
- Do not weaken the assessment service's required transaction contract merely to satisfy an incomplete mock.

### Batch D — Package-category contract
- Canonical categories are defined in `src/shared/domain/package-categories.js`: `documents`, `clothing`, `electronics`, `other`.
- The registry currently recognizes legacy aliases including `GENERAL` for canonical `other`; it does not recognize `BOX`.
- Decide from the domain/schema and persisted-data contract whether `BOX` is invalid stale fixture data or a legitimate legacy stored category that requires an explicit migration/alias.
- Keep new-input validation strict. Do not broaden accepted categories without a domain decision.
- Keep internal payout category normalization consistent with customer and partner pricing.

### Batch E — Booking address and GEO-03 geography resolution
- The booking service resolves pickup and destination coordinates against active ServiceZone boundaries.
- It separately requires a verified Nigerian administrative-boundary snapshot and resolves each point to a State/LGA.
- The four failing tests do not supply `findVerifiedNigeriaAdministrativeBoundarySnapshot` on their injected repository, so they currently fail before the intended assertions.
- Inspect both the repository implementation and test doubles. The production repository method exists in the reviewed branch; test fixtures must represent its contract.
- Do not bypass verified-boundary checks, trust client-submitted State/LGA values, or replace server-resolved IDs with Google Maps labels.
- Address-book/API and frontend integration acceptance remain a separate end-to-end verification gate.

### Batch F — Crosswalk validator finding code
- The implementation emits `NAME_VARIANT_CLASSIFICATION_REQUIRES_DISTINCT_ALIAS`.
- The test expects the older `NAME_VARIANT_CLASSIFICATION_REQUIRES_ALIAS`.
- Confirm the intended finding-code contract and update either implementation or test consistently.
- Preserve the requirement for an alias that is distinct from both source labels; do not weaken alias evidence.

## Booking-address closure criteria

Do not mark booking address resolution complete until all of the following are verified:
1. Customer can create, edit, select and submit a saved pickup/destination address.
2. Address text, verified coordinates, unit/floor and access instructions are carried to the correct booking stop.
3. Backend resolves pickup and destination coordinates to active ServiceZones.
4. Backend independently resolves each coordinate to one verified Nigerian State and LGA.
5. Submitted State/LGA assertions, if present, are checked against the coordinate-resolved result.
6. Booking persists the resolved ServiceZone IDs, coordinates, address snapshots and instructions.
7. Quote generation uses the resolved ServiceZones and fails closed when coverage or pricing is unavailable.
8. Frontend and backend builds, migrations, API tests and an end-to-end booking acceptance test pass.

## Safety and scope

- This document records failures; it does not mark any failure fixed.
- No State/LGA crosswalk decisions are approved by this work.
- No canonical geography or ServiceZone records are changed by this test-triage work.
- No database write or production migration is authorized by this document.
- Batch fixes must be isolated, tested, and recorded separately.

## Work log

### Batch D — Package-category contract (implementation started; tests pending)

Reviewed `src/shared/domain/package-categories.js`:
- Canonical persisted/request category identifiers are `documents`, `clothing`, `electronics`, and `other`.
- `GENERAL` is a recognized legacy alias for canonical `other`.
- `BOX` is not a supported canonical category or registered legacy alias.

The observed Batch D failures came from test fixtures using unsupported `BOX` values and one assertion expecting the legacy alias `GENERAL` instead of the canonical normalized result `other`. The tests were updated to use canonical `other` for package facts and pricing-rate fixtures, and to expect canonical `other` in the normalized payout assessment.

Files changed:
- `test/end-to-end-partner-rate-assessment.service.test.js`
- `test/end-to-end-partner-rate-parity.test.js`
- `test/platform-driver-payout-assessment.service.test.js`
- `test/delivery-leg-dispatch.test.js`

Commits:
- `095a85fbe11d157775eea642335bc2162f722e30`
- `352636e1d7a69faff1095be8117366af8045238c`
- `5f2f0f125c257cb1be1089ba812d66a41810249d`
- `b2823b6eba1bfdfa5666446437b440ac7bea7ffc`

No production category validation was loosened. The focused tests and full suite have not yet been rerun against these commits; Batch D remains unverified until the user supplies test output or CI evidence.
