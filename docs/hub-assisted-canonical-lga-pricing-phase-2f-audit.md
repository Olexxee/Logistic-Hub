# Hub-Assisted Canonical LGA Pricing and Driver Payout — Phase 2F Audit

**Status:** Historical audit baseline and implementation contract. Phase 2F implementation is delivered in `docs/hub-assisted-canonical-lga-pricing-phase-2f.md` and reconciled onto current `main` through PR #465. No production migration or data changes have been performed.
**Depends on:** Canonical corridor persistence and resolver, platform direct parcel pricing, partner parcel pricing, and canonical integration quote geography (PRs #454, #457–#461).

The findings in Sections 1–3 document the pre-Phase 2F baseline and the gap that motivated the implementation. The delivered behavior is described in the companion Phase 2F implementation document.

## 1. Pre-implementation behavior and the gap

### Customer-facing hub-assisted pricing

The existing `PlatformOperationalTariffScope` supports:
- `LOCAL_ZONE`: `ServiceZone` + `LOCAL_PICKUP` or `FINAL_MILE`.
- `HUB_PAIR`: directed origin/destination hub pair + `INTERSTATE_TRANSPORT`.
- `HUB_HANDLING`: one hub + an explicit additional operation type.

`assessPlatformOperationalTariffs` resolves local legs with a `serviceZoneId` locator and interstate legs with a hub-pair locator. It requires an exact availability record and an exact tariff locator; it does not substitute another scope.

At the time of this audit, the canonical integration quote adapter failed closed for `HUB_ASSISTED` requests because the local-LGA tariff adapter did not yet exist. Phase 2F subsequently implemented that adapter; see the companion implementation document.

### Internal local-driver payout

`PlatformDriverPayoutRule` currently requires `serviceZoneId` and scopes rules by service zone, leg type, parcel category, currency and effective version. `assessPlatformDriverPayout` chooses the local pickup origin zone or final-mile destination zone. It does not accept or resolve canonical LGA identity.

The execution-readiness workflow already has the booking context when it assesses local execution. Parcel bookings persist pickup/destination State and LGA IDs. Delivery legs themselves remain ServiceZone/hub route records, so the payout assessment must receive the booking endpoint identity explicitly rather than infer it from coordinates or the leg's zone.

## 2. Phase 2F contract

### Customer operational tariff locator

Add `LOCAL_LGA` to `PlatformOperationalTariffScope` and add nullable `geographicEndpointId` to:
- `PlatformOperationalTariff`
- `PlatformOperationalTariffAvailability`

The allowed locator shapes become:

| Scope | Required locator | Required leg |
|---|---|---|
| `LOCAL_ZONE` | `serviceZoneId` | `LOCAL_PICKUP` or `FINAL_MILE` |
| `LOCAL_LGA` | LGA `geographicEndpointId` | `LOCAL_PICKUP` or `FINAL_MILE` |
| `HUB_PAIR` | distinct origin and destination hub IDs | `INTERSTATE_TRANSPORT` |
| `HUB_HANDLING` | hub ID and operation type | no delivery leg |

For `LOCAL_LGA`, the ServiceZone and all hub locators must be null. For all existing scopes, `geographicEndpointId` must be null. Database constraints/triggers must enforce this shape and verify that the referenced endpoint has `scope=LGA`.

### Canonical hub-assisted quote resolution

When an integration request supplies all four canonical State/LGA IDs:
1. Resolve the directed `PARCEL_DELIVERY` corridor using the shared resolver in the quote transaction and at the quote's single transaction timestamp.
2. Validate both endpoint LGAs, active State/country, effective parcel service membership, and the coordinate-resolved ServiceZone IDs. Coordinates remain route-planning inputs only; they never infer or replace canonical LGA identity.
3. For `LOCAL_PICKUP`, select the origin LGA endpoint's `LOCAL_LGA` availability and tariff.
4. For `INTERSTATE_TRANSPORT`, continue to use the exact directed `HUB_PAIR` availability and tariff.
5. For `FINAL_MILE`, select the destination LGA endpoint's `LOCAL_LGA` availability and tariff.
6. If any exact required availability or tariff is absent, return no quote. Never substitute `LOCAL_ZONE`, reverse hub pair, nearest hub, or another LGA.
7. Persist the canonical request and resolver result in the quote's route snapshot. Acceptance re-runs corridor resolution, endpoint serviceability, route planning and all selected operational tariff checks. Compare policy snapshots while excluding only volatile `resolvedAt`.

For a State-to-State corridor with explicit LGA fallback, the corridor resolver may authorize the geographic route. Local pickup and final-mile pricing still require the exact origin and destination LGA tariffs. State fallback is not a substitute for LGA local tariffs.

### Endpoint creation and admin authoring

A State/LGA corridor record is not a prerequisite for configuring a local LGA tariff. The LGA `GeographicEndpoint` identity must be available independently of a directed corridor.

Recommended admin API contract: accept canonical `stateId` + `lgaId` for a `LOCAL_LGA` tariff or availability locator. Within the same transaction:
- validate that the LGA belongs to the supplied State;
- upsert the immutable endpoint identity `LGA:<lgaId>`;
- persist its `geographicEndpointId` on the tariff/availability record.

This avoids requiring an administrator to create a dummy LGA-to-LGA corridor just to register a local tariff. Endpoint creation does not create or enable a corridor.

For tariff publication and availability enablement, validate active State/country and effective parcel-service membership for the LGA. Keep this separate from corridor availability and from driver/hub/partner execution readiness.

### Internal driver payout locator

Extend `PlatformDriverPayoutRule` with nullable `geographicEndpointId` and make `serviceZoneId` nullable. Enforce exactly one locator:
- legacy rule: `serviceZoneId` populated, `geographicEndpointId` null;
- canonical rule: LGA `geographicEndpointId` populated, `serviceZoneId` null.

Canonical rules are restricted to `LOCAL_PICKUP` and `FINAL_MILE`; the endpoint must be an LGA endpoint. Preserve category, weight band, currency, effective window, version, overlap rejection and audit reason semantics.

At execution-readiness assessment:
- local pickup uses `ParcelBooking.pickupStateId/pickupLgaId`;
- final mile uses `ParcelBooking.destinationStateId/destinationLgaId`;
- if canonical booking endpoint identity is present, resolve only the canonical payout rule. Do not fall back to a ServiceZone payout rule;
- legacy bookings with no persisted canonical identity retain the ServiceZone payout path.

The payout assessment and its acceptance/revalidation snapshot must include the canonical endpoint identity and rule version. Never derive driver compensation from customer operational tariff, platform charge or partner transport cost.

## 3. Data and lifecycle safeguards

- Additive migration only: nullable endpoint columns, new enum value, restrictive FKs, locator CHECK constraints/triggers and indexes.
- No backfill from existing ServiceZone tariffs or payout rules.
- Existing `LOCAL_ZONE`, `HUB_PAIR`, `HUB_HANDLING` and ServiceZone payout rows remain unchanged.
- No automatic all-LGA tariff generation and no automatic payout rule generation.
- Customer charge and driver payout remain separate authorities and separate snapshots.
- Accepted quote, booking, execution snapshot, payout, payable, ledger and settlement records remain immutable under later tariff changes.
- Do not change payment, settlement, recovery or idempotency invariants.

## 4. Required test matrix before implementation can be considered complete

1. LOCAL_LGA tariff and availability accept valid LGA endpoint identity and reject State endpoints.
2. LOCAL_LGA rejects ServiceZone/hub locator contamination and non-local leg types.
3. Existing LOCAL_ZONE, HUB_PAIR and HUB_HANDLING behavior remains unchanged.
4. Canonical hub-assisted quote uses origin LGA for pickup, exact hub pair for interstate, destination LGA for final mile.
5. Missing/disabled/expired local-LGA availability or tariff blocks the quote without zone fallback.
6. State fallback may authorize the corridor but does not bypass missing local-LGA tariffs.
7. A changed corridor policy, endpoint service membership, operational tariff version or route plan invalidates quote acceptance.
8. Canonical driver payout resolves from booking endpoint LGA for the relevant local leg and never reads customer tariff amounts.
9. Missing canonical payout rule fails execution readiness; it does not fall back to the legacy zone rule.
10. Legacy bookings and ServiceZone payout rules continue to work.
11. Overlapping customer tariff bands and payout bands remain rejected within the exact locator identity.
12. Disposable PostgreSQL migration tests verify legacy-row preservation, exact-one-locator constraints, endpoint-scope enforcement and FK behavior.

## 5. Non-goals

- No coordinate-to-LGA inference.
- No automatic driver LGA coverage backfill.
- No changes to dispatch eligibility or driver capability policy.
- No automatic tariff pricing recommendations.
- No production migration or data changes without a separate read-only preflight and explicit approval.
