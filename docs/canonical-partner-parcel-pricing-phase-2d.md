# Canonical Partner Parcel Pricing — Phase 2D Implementation

**Status:** Implemented on a stacked feature branch; pending CI review.
**Depends on:** PR #454 (corridor persistence/admin), PR #457 (shared resolver), PR #458 (platform direct canonical pricing).
**Audit:** `docs/canonical-partner-parcel-pricing-phase-2d-audit.md`.

## Delivered

- `PartnerRate` supports either a legacy ServiceZone pair or a canonical `GeographicCorridor` locator.
- Existing zone-pair columns are nullable only to permit the canonical locator. Database CHECK constraint requires exactly one locator shape; existing records remain zone-pair records.
- Canonical partner rate rows are restricted to `PARCEL_DELIVERY` and must match the referenced corridor's service type through a database trigger.
- Customer end-to-end partner assessment resolves persisted booking State/LGA endpoints through the shared resolver, validates that the booking's persisted ServiceZone IDs are current LGA service memberships, and queries canonical partner rates by corridor ID only.
- Canonical quote snapshots retain the resolver result (corridor ID, match mode, policy version, endpoint IDs, effective service membership and resolver version). Acceptance re-runs the assessment and compares the complete geographic resolution, partner/rate-card versions, package rate bands, PricingRule version and monetary totals.
- Admin PartnerRate quote issuance and acceptance support canonical corridors and use the same resolver and service-zone membership checks.
- Partner rate authoring accepts either a canonical corridor ID or a complete legacy zone pair; mixed and partial locators are rejected. Canonical authoring validates the corridor type but deliberately does not require corridor enablement/effective availability.
- Admin rate-card read model includes canonical corridor endpoint details.
- OpenAPI and focused assessment/validator tests updated.

## Preserved boundaries

- `PartnerRateCard` and `PartnerAgreement` remain partner transport pricing authorities.
- `PricingRule` remains the platform connection-fee authority, retaining origin ServiceZone-specific selection before global fallback.
- Manual admin partner quotes remain unchanged.
- Rate-card versioning, agreement/partner eligibility, package band matching, same-card multi-package coverage, and amount semantics remain unchanged.
- Legacy ServiceZone-based partner rates continue to use the existing query path.
- No automatic legacy-rate backfill or conversion.
- Accepted quote snapshots and downstream booking/payment/payable/settlement amounts remain immutable.

## Migration

`20261221160000_partner_rate_canonical_corridors`:
- Drops NOT NULL from the two legacy zone locator columns.
- Adds nullable `geographicCorridorId` and its restrictive FK.
- Adds exact-one-locator CHECK constraint.
- Adds corridor/package lookup index.
- Adds a trigger rejecting corridor/service-type mismatch and non-parcel canonical partner rates.

This is an additive, no-backfill migration. It has not been applied to production.

## Known follow-up before merge

- Full backend regression and PostgreSQL migration/integrity workflows must pass on this stacked branch.
- Review admin read-model consumers for nullable legacy ServiceZone relations.
- Validate the Prisma migration against disposable PostgreSQL, including existing legacy rate preservation, canonical insert, mixed-locator rejection, and service-type mismatch rejection.
- Do not merge this branch or apply its migration to production until the parent corridor and resolver PRs are merged and the complete stack is reviewed.
