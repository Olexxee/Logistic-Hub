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

### Batch B — Execution readiness fixtures (implementation started; tests pending)

Two failures were traced to test-fixture defects rather than a demonstrated production eligibility defect:
- The “no single rate card covers all packages” fixture duplicated a 500g package, while its only rate covered 0–1,000g. The fixture therefore described a card that did cover every package. The second package is now 1,500g in both the booking facts and accepted-quote snapshot.
- The automatic-selection replay fixture's transaction mock always returned `null` from `deliveryLegExecutionSnapshot.findFirst`, even after it had stored a snapshot. It now searches the in-memory snapshots by delivery-leg ID so the second system-selection attempt observes the existing immutable snapshot.

File changed: `src/modules/execution-readiness/execution-readiness.service.test.js`

Commit: `b12bfd7133ed7d99c57b4a6276d45ddd34150272`

No production execution-readiness logic was changed in this batch. Verification is pending.

### Batch C — Customer hub-assisted quote route selection (implementation started; tests pending)

The seven customer-quote failures were not caused by a missing production transaction delegate. The test fixture exposed the actual route-selection mismatch:
- Booking package category was canonical `documents`.
- Hub `acceptedParcelTypes` contained the recognized legacy value `DOCUMENT`.
- `delivery-route-planner.js` compared these values literally, rejected both otherwise eligible hubs, and fell back to the END_TO_END partner-rate path.
- That fallback then invoked partner-rate assessment, whose required transaction delegates were not present in the hub-assisted test harness. The missing-delegate exception was a downstream symptom of incorrect hub eligibility.

The route planner now normalizes package categories on both sides through `resolveStoredPackageCategory`. It still rejects unknown categories and still enforces hub capacity. This preserves strict category validation while recognizing the existing `DOCUMENT` → `documents` legacy mapping.

File changed: `src/modules/delivery-legs/delivery-route-planner.js`

Commit: `ae154427abb943bc5429fa12f64fbf1376a0a35c`

The existing hub-assisted quote fixture exercises this compatibility case. Focused and full-suite verification are pending.

### Batch E — GEO-03 booking geography test fixtures (implementation started; tests pending)

The four failing booking tests injected repositories without the verified administrative-boundary snapshot method. The production repository already implements that method. The tests now supply a small, internally consistent verified-boundary fixture with approved State/LGA mappings and a canonical snapshot digest.

File changed: `test/geo03-service-zone-resolution.test.js`

Commit: `639822a1e191239b33901681e5bad0ae8a5be163`

The production fail-closed checks remain unchanged. The fixture tests both coordinate-resolved ServiceZone IDs and verified administrative resolution; verification is pending.

### Batch F — Crosswalk validator finding-code assertion (implementation started; tests pending)

The validator's current finding code is `NAME_VARIANT_CLASSIFICATION_REQUIRES_DISTINCT_ALIAS`, which explicitly captures the requirement that the alias differ from both source labels. The test now asserts that current contract instead of the superseded `NAME_VARIANT_CLASSIFICATION_REQUIRES_ALIAS`.

File changed: `test/nigeria-crosswalk-adjudication.test.js`

Commit: `6d5b107b0e83fa481042800760b0ca40cd1b7d72`

The validator was not weakened. Verification is pending.

### Batch A — Staging diagnostics excluded from automatic unit-test discovery (implementation started; tests pending)

The two staging failures came from standalone diagnostics named `scripts/test-staging-*.js`. Because the repository's test command is `node --test`, Node discovered and executed these scripts as test modules. They intentionally connect to a staging database and are not ordinary unit tests.

The scripts have been renamed so they are no longer matched by test discovery:
- `scripts/staging-db-connection-check.js`
- `scripts/staging-shared-prisma-check.js`

Explicit commands were added:
- `npm run db:diagnose:staging-connection`
- `npm run db:diagnose:staging-prisma`

The diagnostic behavior and fail-on-connection-error behavior are retained. Staging checks are not being silently skipped; they are now opt-in diagnostics rather than part of every unit-test run.

Commits:
- `219088570b27f99a3232f19a1ba731530b67eb22`
- `e11bdf8509791eb5383903e7fd8eacee429478e6`
- `cc336abcf627c7a3ed88a8b2fe9aee4bf70a8af9`
- `ee0390b0a09d2c4b0869b05f3d9670ac5ad976a6`
- `379fa6eae932b8f1be816b8b6e476a508026923d`

Verification is pending. The renamed diagnostics still need to be run explicitly against the intended staging environment.



### Verification update — full repository run

User-reported full-suite result after the earlier focused batches:

| Result | Count |
|---|---:|
| Tests discovered | 1,208 |
| Passed | 1,189 |
| Failed | 2 |
| Skipped | 17 |
| Runtime | 90,577.894337 ms |

The reduction from 1,210 to 1,208 discovered tests is expected after moving the two staging-only diagnostics out of Node's automatic test discovery. The 17 skipped tests remain unchanged.

Both remaining failures were in `test/delivery-plan.test.js`:
- Cross-state route selection fell back to `END_TO_END` instead of selecting `HUB_ASSISTED`.
- A pinned integration hub-assisted route was rejected with `DELIVERY_ROUTE_SNAPSHOT_INVALID`.

Root cause: the delivery-plan test fixtures still used unsupported package category `BOX`. The canonical category registry accepts `documents`, `clothing`, `electronics`, and `other`; it recognizes specific legacy aliases but not `BOX`. Since hub eligibility now normalizes and validates package categories, these fixtures made otherwise eligible hubs ineligible. The pinned-route revalidation correctly failed closed for the same invalid category.

Correction:
- Updated `test/delivery-plan.test.js` fixtures from `BOX` to canonical `other`, including hub accepted-parcel types and package facts.
- Preserved the deliberately incompatible hub fixture using `DOCUMENT` (canonical `documents`) so the test continues to verify category filtering.

Commit: `e05b1a5b016c3dbbc7e1b7063088d226478c6724`

Verification status: the updated file was fetched back from the target branch and confirmed to contain no remaining `"BOX"` fixture literals. The focused delivery-plan test and full repository suite have **not yet been rerun**. Do not mark this batch resolved until those results are supplied.


### Final verification — full repository suite clean

User-reported full-suite result after commit `e05b1a5b016c3dbbc7e1b7063088d226478c6724`:

| Result | Count |
|---|---:|
| Tests discovered | 1,208 |
| Passed | 1,191 |
| Failed | 0 |
| Skipped | 17 |
| Cancelled | 0 |
| Todo | 0 |
| Runtime | 74,110.426323 ms |

All previously recorded 30 test failures are now cleared in the full-suite run. The two fewer discovered tests compared with the original 1,210-test baseline are the staging-only diagnostic scripts now invoked explicitly through `npm run db:diagnose:staging-connection` and `npm run db:diagnose:staging-prisma`.

The focused eight-file regression batch also passed 102/102 before this final full-suite run.

**Status:** full repository automated test suite verified clean based on user-provided output. The 17 skipped tests remain skipped; their reasons were not included in the supplied output. Staging database diagnostics still require explicit execution against the intended staging environment. Booking-address lifecycle end-to-end acceptance remains a separate, open sign-off gate and is not closed by this test result.
