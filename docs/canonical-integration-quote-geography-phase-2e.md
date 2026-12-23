# Canonical Geography for Integration Quote Sessions — Phase 2E

**Status:** Implemented and reconciled onto current `main` through PR #465; all CI validation passed 2026-12-23.
**Depends on:** Canonical corridor persistence/resolver, platform direct parcel pricing and partner parcel pricing (PRs #454, #457–#460).

## Contract

The integration quote creation request may supply either:
- no canonical endpoint identifiers, retaining the existing coordinate/ServiceZone compatibility path; or
- all four explicit identifiers: `pickupStateId`, `pickupLgaId`, `destinationStateId`, and `destinationLgaId`.

Partial canonical identity is rejected. Pickup and destination LGAs must differ. The shared corridor resolver validates that each LGA belongs to its supplied State, both endpoint States/country are active, each LGA has effective parcel service-zone membership, and a directed canonical corridor is eligible.

Coordinates remain required for route planning and location-dependent execution. They are not used to infer or overwrite the supplied canonical State/LGA identity. Existing optional ServiceZone IDs remain compatibility hints to the coordinate resolver; the canonical assessor separately verifies that the resolved booking ServiceZones are current memberships of the supplied endpoint LGAs.

## Pricing behavior

- `LOCAL_DIRECT`: canonical requests use the shared corridor resolver and canonical `PlatformRouteAvailability` / `PlatformRouteRate` records only. The resolved coordinate ServiceZone pair must belong to the canonical endpoint LGAs.
- `END_TO_END`: canonical requests use the shared resolver and canonical `PartnerRate` records. `PricingRule` remains the separate platform connection-fee authority, retaining origin-ServiceZone-specific then global selection.
- `HUB_ASSISTED`: canonical requests use LGA-scoped local pickup/final-mile tariffs and exact directed hub-pair interstate tariffs. Missing or ineffective required tariffs fail closed with `REQUIRES_OPERATIONAL_PRICING`; canonical requests never fall back to legacy `LOCAL_ZONE` tariffs.
- Legacy requests that omit all four canonical IDs retain the previous coordinate/ServiceZone pricing path.

## Persistence and acceptance

- `IntegrationQuoteSession` stores the four nullable canonical endpoint IDs. A database CHECK constraint requires all four to be null or all four to be populated.
- Composite LGA/State foreign keys prevent storing an LGA under the wrong State.
- Each option's route snapshot stores a versioned `geographicRequest` and the canonical `geographicResolution` (corridor ID, match mode, policy version, endpoint IDs, endpoint service memberships, resolver version).
- Quote acceptance reloads the persisted canonical IDs, re-resolves the directed corridor at one transaction timestamp, rechecks endpoint serviceability and commercial pricing, and compares the route snapshot while excluding only the resolver's volatile `resolvedAt` timestamp.
- A changed corridor policy, endpoint service membership, route plan, tariff/rate-card version or commercial amount invalidates the quote. Idempotent replays return the original stored response and do not re-resolve.
- Accepted quote and downstream booking/payment/settlement snapshots remain immutable.

## Migration

`20261221180000_integration_quote_canonical_geography` adds four nullable endpoint ID columns, an all-or-none CHECK constraint, composite LGA/State foreign keys and lookup indexes. It performs no backfill and does not alter existing quote sessions.

## Deliberate non-goals

- No coordinate-to-LGA inference.
- No automatic mapping from legacy ServiceZone records to canonical endpoints.
- No fallback from canonical hub-assisted pricing to legacy ServiceZone tariffs or unscoped hub-pair pricing.
- No change to integration billing agreement eligibility, idempotency, package measurement requirements, payment attestation or settlement behavior.
- No production migration or data change in this phase.
