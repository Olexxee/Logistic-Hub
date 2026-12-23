# Hub-Assisted Canonical LGA Tariffs and Local Driver Payout — Phase 2F

**Status:** Implemented and reconciled onto current `main` through PR #465; all CI validation passed 2026-12-23.
**Design audit:** `docs/hub-assisted-canonical-lga-pricing-phase-2f-audit.md`.

## Customer-facing operational tariffs

- Add `LOCAL_LGA` to `PlatformOperationalTariffScope`.
- `PlatformOperationalTariff` and `PlatformOperationalTariffAvailability` support either the legacy ServiceZone locator or the canonical LGA endpoint locator, according to scope.
- Admin authoring accepts `stateId` + `lgaId`; a shared transactional helper validates parentage and creates/reuses the immutable `LGA:<lgaId>` GeographicEndpoint.
- Publishing a LOCAL_LGA tariff and enabling LOCAL_LGA availability require active State/country and effective parcel service-zone membership.
- Database CHECK constraints, restrictive FKs and triggers enforce scope shape and require an LGA endpoint for LOCAL_LGA records.
- Existing LOCAL_ZONE, HUB_PAIR and HUB_HANDLING records and assessment paths remain unchanged.

## Canonical hub-assisted quote assessment

When an integration quote includes all four explicit State/LGA IDs:
1. The shared directed corridor resolver validates corridor policy and endpoint serviceability.
2. The coordinate-resolved local ServiceZones must be current memberships of the supplied canonical LGAs.
3. LOCAL_PICKUP selects the origin LGA tariff.
4. INTERSTATE_TRANSPORT continues to select the exact directed HUB_PAIR tariff.
5. FINAL_MILE selects the destination LGA tariff.
6. Any missing/disabled/expired exact locator blocks the quote; there is no LOCAL_ZONE or reverse-hub fallback.
7. Route snapshots include the canonical request, corridor resolution and the exact LGA endpoint IDs used by local legs. Quote acceptance re-resolves and re-assesses at one transaction timestamp.

State fallback can authorize the corridor only when explicitly configured. It does not replace the required origin and destination LGA local tariffs.

Legacy integration quote requests that omit all four canonical IDs retain the existing LOCAL_ZONE path.

## Internal driver payout

- `PlatformDriverPayoutRule` supports either a legacy ServiceZone locator or a canonical LGA GeographicEndpoint locator.
- Canonical rules are restricted to LOCAL_PICKUP and FINAL_MILE and are published only when the LGA has effective parcel serviceability.
- Execution readiness passes the persisted ParcelBooking endpoint identity into payout assessment.
- LOCAL_PICKUP resolves only the booking pickup LGA payout rule; FINAL_MILE resolves only the destination LGA payout rule.
- Canonical bookings never fall back to a legacy ServiceZone payout rule. Legacy bookings with no canonical endpoint identity retain the existing ServiceZone payout path.
- Payout assessment and dispatch acceptance snapshots include the geographic endpoint, State/LGA identity and payout-rule version.
- Customer operational tariffs, partner transport costs and platform charges are not read as a source of driver compensation.

## Migration

- `20261221190000_add_local_lga_operational_tariff_scope` adds the enum value in a separate migration.
- `20261221200000_hub_assisted_canonical_lga_pricing` adds nullable endpoint locators, exact scope constraints, endpoint FKs, LGA-scope triggers and indexes; it makes the legacy payout ServiceZone locator nullable and enforces exactly one payout locator.
- No backfill or legacy conversion. All existing rows retain their ServiceZone locators.
- Migrations have not been applied to production.

## Frontend

- Hub-assisted operational pricing administration can create and enable LOCAL_LGA customer tariffs by State/LGA while retaining legacy LOCAL_ZONE and hub scopes.
- A separate Local Driver Payout Rules page manages canonical LGA and legacy ServiceZone payout rules. It keeps driver compensation visibly separate from customer tariff configuration.

## Safeguards

- No coordinate-to-LGA inference.
- No automatic all-LGA tariff or payout generation.
- No legacy fallback for canonical requests.
- No production schema/data changes or deployment have been performed. Production migration remains a separate `REVIEWED_SCOPED` operation.
- Existing payment, settlement, recovery and idempotency invariants remain unchanged.
