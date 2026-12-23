# Phase 2C — Platform direct parcel pricing on canonical corridors

**Status:** Implemented on `reconcile/canonical-pricing-on-main` (PR #465); CI validation passed 2026-12-23.  
**Scope:** canonical locator support for platform direct parcel availability and tariffs, quote assessment, customer quote creation/acceptance, admin controls and migration.  
**Out of scope:** partner rate cards, hub-assisted tariffs, driver payout rules, ride pricing, integration quote endpoint migration, frontend controls, production migration or tariff/data changes.

## 1. Persistence contract

The existing commercial authorities remain authoritative:

- `GeographicCorridor` defines the directed geographic route and policy.
- `PlatformRouteAvailability` controls platform direct parcel commercial-channel availability.
- `PlatformRouteRate` defines package category/weight/dimension bands, currency, customer transport charge, platform charge and driver payout.

Both `PlatformRouteAvailability` and `PlatformRouteRate` now support one of two mutually exclusive locators:

1. Legacy: both origin and destination service-zone IDs populated; geographic corridor ID null.
2. Canonical: geographic corridor ID populated; both service-zone IDs null.

Database CHECK constraints reject half-filled zone pairs and mixed locator shapes. Canonical rows have a foreign key to `GeographicCorridor`; database triggers reject serviceType mismatches. Availability is unique per canonical corridor/service type. Existing legacy rows and uniqueness remain intact.

No legacy rate or availability row is backfilled, cloned, re-keyed or deleted.

## 2. Canonical assessment contract

`assessPlatformRouteTariffs` now accepts either the legacy zone-pair contract or all four canonical booking endpoint IDs:

- `originStateId`
- `originLgaId`
- `destinationStateId`
- `destinationLgaId`

Canonical input cannot be mixed with service-zone IDs and cannot be partial.

For canonical input, the service first calls the shared Phase 2B resolver inside the caller's transaction and at the caller's single `now` timestamp. It then queries availability and active rates by the resolved `geographicCorridorId` only. It never queries a legacy zone-pair tariff for a canonical request.

The existing package matching, weight bands, dimensions, currency, effective windows, overlap/ambiguity rejection, BigInt arithmetic and customer/platform/driver amount separation remain unchanged.

The quote snapshot includes the geographic resolution, corridor ID, match mode, policy version and per-package commercial rate versions. Driver payout remains internal.

## 3. Customer quote lifecycle

The customer shipment quote flow uses canonical pricing for a `LOCAL_DIRECT` booking when all four persisted endpoint identity fields are present. New customer bookings already persist those identities through the canonical booking endpoint identity path.

- If all four IDs are present, only canonical corridor pricing is considered.
- If some but not all are present, assessment fails with `BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE`; legacy pricing is not used as a fallback.
- If all four are absent, the legacy zone-pair path remains available for pre-existing legacy bookings.

At acceptance, canonical quotes are re-assessed in the same serializable transaction. The current corridor resolution and policy version, endpoint service availability, active tariff snapshot, customer amounts and internal driver payout must still match the offered quote. A corridor policy change or pricing change rejects acceptance and requires a fresh quote. Accepted snapshots and financial amounts remain pinned.

The integration quote API remains on its existing legacy route-resolution path in this phase. It currently derives service zones from coordinates and does not persist canonical booking endpoint identities; the implementation intentionally does not infer canonical State/LGA identity from coordinates at the pricing adapter boundary. Its migration requires a separate API contract decision.

## 4. Administrative controls

Existing platform route pricing admin endpoints now accept either:

- `originServiceZoneId + destinationServiceZoneId`; or
- `geographicCorridorId`.

Mixed locators are rejected. Canonical corridor tariffs can be drafted, edited, listed, enabled/disabled for commercial availability, published and retired using the existing actor-attributed audit lifecycle.

Publishing a canonical tariff requires:
- matching corridor service type;
- enabled and effective geographic corridor;
- enabled and effective platform route availability;
- valid canonical package weight band;
- no overlapping active tariff for the same corridor, category, currency, weight band and effective period.

Endpoint LGA serviceability is checked at quote assessment by the shared resolver, because a State-scoped corridor can serve different requested LGA pairs under explicit fallback authorization. Publishing a tariff does not claim driver, hub, partner or dispatch readiness.

## 5. Migration

`20261221150000_platform_route_canonical_corridors` is additive:

- makes legacy zone locator columns nullable;
- adds nullable `geographicCorridorId` columns;
- adds corridor foreign keys;
- adds exact-one-locator CHECK constraints;
- adds canonical availability uniqueness and canonical rate lookup index;
- adds serviceType consistency triggers.

The migration preserves every existing legacy record. It performs no backfill, conversion, tariff creation, booking mutation or financial data change.

## 6. Test requirements

Covered in this phase:
- canonical exact-LGA quote uses corridor ID for both availability and rate queries;
- no legacy zone tariff lookup when canonical corridor is missing;
- partial/mixed canonical and legacy locators are rejected;
- canonical admin availability and tariff draft creation;
- canonical tariff publication uses corridor availability and corridor policy, not service-zone boundary checks;
- customer direct quote snapshots corridor ID and policy version;
- partial booking endpoint identity cannot fall back to legacy pricing;
- quote acceptance revalidates corridor policy version and rejects stale quotes;
- existing legacy zone pricing tests remain intact.

PR #465 validation passed Prisma schema/client generation, OpenAPI validation, disposable PostgreSQL migration application, migration-history checks, PostgreSQL/API integrity tests, the full backend regression suite and application topology.

## 7. Rollout safeguards

- Do not apply this migration to production without a fresh read-only preflight and explicit approval.
- Do not create canonical corridor availability or tariff records automatically.
- Do not clone existing zone tariffs into LGA or State corridors.
- Do not change partner, hub, payout, ride, payment, ledger, payable or settlement pricing in this phase.
- Do not treat corridor or tariff publication as execution readiness.
