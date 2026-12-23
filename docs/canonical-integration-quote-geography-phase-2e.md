# Canonical Geography for Integration Quote Sessions — Phase 2E

**Status:** Implemented and reconciled onto current `main` through PR #465; all CI validation passed 2026-12-23.
**Depends on:** Canonical corridor persistence/resolver, platform direct parcel pricing and partner parcel pricing (PRs #454, #457–#460).

## Contract

The integration quote creation request may supply either:
- no canonical endpoint identifiers, retaining the existing coordinate/ServiceZone compatibility path; or
- all four explicit identifiers: `pickupStateId`, `pickupLgaId`, `destinationStateId`, and `destinationLgaId`.

Partial canonical identity is rejected. Pickup and destination LGAs must differ. The shared corridor resolver validates that each LGA belongs to its supplied State, both endpoint States/country are active, each LGA has effective parcel service-zone membership, and a directed canonical corridor is eligible.

Coordinates remain required for route planning and location-dependent execution. In canonical-ID mode, coordinates do not infer or overwrite State/LGA identity and are not used to resolve administrative service zones. The server resolves current Parcel Delivery service zones directly from exact canonical LGA membership and effective availability; optional ServiceZone IDs are hints that must match those resolved zones. Requests omitting all four canonical IDs retain the legacy coordinate-based resolver and its verified-boundary requirement.

## GEO-14D resolver correction

The original Phase 2E implementation persisted canonical endpoint IDs and used canonical corridors for pricing, but its default service-zone resolver still called the coordinate-based administrative resolver. That left canonical requests dependent on a verified boundary snapshot, contrary to the intended contract.

The GEO-14D correction changes both quote creation and option acceptance:

- When all four canonical endpoint IDs are present, service zones are resolved through `resolveParcelServiceZonesByAdministrativeIdentity`.
- The resolver validates active Nigerian State/LGA parentage, exact LGA Parcel Delivery membership and effective service availability, and checks any supplied ServiceZone hints.
- No administrative boundary snapshot or polygon inference is loaded in canonical-ID mode.
- When all four IDs are omitted, the coordinate-only compatibility path remains unchanged and still requires a usable verified/provisional administrative snapshot.
- Quote acceptance reuses the persisted State/LGA IDs and re-resolves the same way; it does not fall back to coordinates for a canonical session.

Regression coverage proves canonical quote creation and acceptance succeed with the administrative boundary dataset unavailable, while legacy coordinate-only requests still fail closed without it.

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

- No coordinate-to-LGA inference for canonical-ID requests. Legacy coordinate-only compatibility requests still use the verified spatial resolver.
- No automatic mapping from legacy ServiceZone records to canonical endpoints.
- No fallback from canonical hub-assisted pricing to legacy ServiceZone tariffs or unscoped hub-pair pricing.
- No change to integration billing agreement eligibility, idempotency, package measurement requirements, payment attestation or settlement behavior.
- No production migration or data change in this phase.
