# Canonical Partner Parcel Pricing — Phase 2D Audit

**Status:** Audit baseline and implementation complete; canonical partner pricing is reconciled onto current `main` through draft PR #465. CI validation passed 2026-12-23.
**Implementation branch:** `feature/integration-canonical-geography-quotes` (includes PRs #457–#463). **Reconciliation branch:** `reconcile/canonical-pricing-on-main`.
**Scope:** Partner end-to-end parcel rate cards and admin-issued partner-rate quotes. No production data changes, production migrations, or deployments have been performed.

The findings in the following baseline sections describe the pre-Phase 2D implementation. The completed implementation and validation status are recorded at the end of this document.

## Current pricing authority

Partner transport pricing is owned by `PartnerRate` rows inside a versioned `PartnerRateCard`, which belongs to a `PartnerAgreement`. The rate card carries currency and effective dates; the agreement and partner must be active, and the partner must be verified. Rate rows carry directed origin/destination `ServiceZone` IDs, service type, package category and package-dimension/weight bands, transport amount, transit estimate, and active state.

The platform connection fee is a separate `PricingRule`. The end-to-end assessment chooses an origin-service-zone-specific active rule first, then a global rule. It must remain separate from partner transport cost and must not be copied into PartnerRate.

## Runtime paths found

### Customer end-to-end quote

`customer-shipment-quotes.service.js` calls `assessEndToEndPartnerRates` for `END_TO_END` routes. It currently passes only coordinate-resolved service-zone IDs. The assessment:
- Selects the platform connection fee independently from `PricingRule`.
- Selects active partner rates by the exact directed service-zone pair.
- Groups rates by rate card and only returns a card when exactly one matching rate covers every package.
- Sorts eligible cards by total customer charge.
- Snapshots partner/rate-card/rate versions and the platform PricingRule ID/version.

On acceptance, the service re-runs the assessment and compares partner, agreement, rate-card version, selected rate, PricingRule version, all amounts, and package-rate snapshots. This is the correct revalidation boundary to extend for canonical corridors.

### Admin-issued partner-rate quote

`partner-pricing.quote.service.js` accepts a selected `partnerRateId`, validates it against the booking's zone pair and active partner agreement/rate card, then snapshots rate/card/agreement and transport amount. Acceptance independently revalidates the same zone-pair identity and snapshot. This path also needs canonical locator support; otherwise administrators could not select or issue a quote from a canonical PartnerRate.

### Manual admin partner quote

Manual quotes use an active PartnerAgreement and an explicitly reasoned transport charge. They do not select a PartnerRate. They are not part of the canonical PartnerRate adapter and should remain unchanged in Phase 2D.

## Gaps and required design

1. `PartnerRate` has mandatory legacy zone-pair columns and no canonical corridor locator.
2. The shared end-to-end assessment requires a zone pair and cannot resolve persisted State/LGA booking endpoints.
3. Customer quote snapshots do not carry a canonical geographic resolution object for partner options.
4. Acceptance re-assesses partner rates using only zone IDs. It must re-run the shared canonical corridor resolver and compare the returned corridor ID, match mode, policy version, requested endpoint IDs, and fallback authorization with the stored quote snapshot.
5. Admin rate quote issue and acceptance are also zone-pair-only.
6. Admin rate creation validates two active ServiceZones and has no canonical corridor input.
7. Rate-card versioning, agreement eligibility, package band ambiguity rejection, and PricingRule selection are existing invariants and must not be weakened.

## Phase 2D implementation contract

### Persistence

- Add nullable `PartnerRate.geographicCorridorId`.
- Make legacy `originServiceZoneId` and `destinationServiceZoneId` nullable.
- Enforce exactly one locator shape:
  - legacy: both zone IDs present and corridor ID null; or
  - canonical: corridor ID present and both zone IDs null.
- Add FK to `GeographicCorridor`, index by corridor/service/package/status, and a database trigger/check ensuring the corridor service type matches the rate service type.
- Canonical PartnerRate rows are parcel-only in this phase (`PARCEL_DELIVERY`); preserve existing legacy ride/other service rates.
- No backfill, cloning, or inferred mapping of legacy zone rates. Existing rows remain untouched.
- Keep `PartnerRateCard`, `PartnerAgreement`, currency, effective dates, versioning, package bands, and partner transport amount semantics unchanged.

### Canonical assessment

- Extend the existing shared assessment to accept either:
  - legacy origin/destination service-zone IDs; or
  - all four persisted State/LGA endpoint IDs plus the origin service-zone ID needed for PricingRule selection.
- For canonical input, call `resolveGeographicCorridor` in the caller's transaction and at the caller's single `now` timestamp.
- Query canonical PartnerRate rows only by the resolved corridor ID. Never fall back to legacy zone-pair rates for canonical requests.
- Keep PricingRule resolution independent and preserve origin-zone-specific then global selection.
- Preserve same-card all-packages coverage, exact-one-band matching, amount sorting, and all current agreement/card/partner eligibility checks.

### Quote snapshots and acceptance

- Store the typed geographic resolution beside existing partner/rate-card and PricingRule snapshots.
- Re-assess canonical corridor, partner rate card, package bands, and PricingRule in the same acceptance transaction.
- Reject acceptance if corridor policy/version/effective state, endpoint serviceability, selected partner rate/card/agreement, PricingRule, package facts, or monetary amounts changed.
- Idempotent accepted-quote replay continues returning the immutable accepted snapshot; it must not re-resolve current corridor or tariffs.
- Accepted quote, booking pricing snapshot, partner payable, and settlement amounts remain immutable under future corridor/rate-card changes.

### Admin rate authoring and quote issuance

- Extend PartnerRate create validation to accept either the complete legacy zone pair or a canonical corridor ID, never mixed/partial locators.
- Canonical authoring validates that the corridor exists and is `PARCEL_DELIVERY`; corridor enablement and effective availability remain independent from tariff authoring. Quote assessment, not rate creation, enforces effective corridor availability.
- Snapshot canonical resolution in an admin-issued PartnerRate quote and revalidate it on acceptance.
- Preserve reasoned operational audit events and rate-card publish/version lifecycle.

## Explicit non-goals

- No changes to manual admin partner quotes.
- No universal tariff table.
- No PricingRule schema change or conversion to corridor-keyed connection fees.
- No partner execution, hub handling, driver payout, ride pricing, dispatch, payment, payable, or settlement redesign.
- No coordinate-to-LGA inference.
- No production migration, production SQL, backfill, seed, merge, or deployment.

## Required tests

- Legacy zone-pair partner rates continue to quote and accept unchanged.
- Canonical exact LGA corridor quotes and accepts.
- Explicit State fallback quotes and accepts only when allowed.
- Disabled, future, expired, or policy-version-changed exact corridor blocks; State fallback must not bypass an existing but unavailable exact corridor.
- Reverse direction is not matched.
- Mixed/partial locators are rejected at API and database layers.
- Corridor service type mismatch is rejected by database integrity.
- A canonical request never selects legacy zone-pair PartnerRate rows.
- Origin-specific PricingRule still wins over global; missing rule blocks separately from partner coverage.
- Multi-package same-card matching and ambiguous package bands remain enforced.
- Rate card/agreement/partner suspension, version changes, PricingRule changes, and package changes invalidate unaccepted quotes.
- Accepted replay remains immutable after later corridor or rate-card changes.
- Admin-selected PartnerRate quote issuance and acceptance use the same canonical resolution rules.
- Manual admin quote behavior remains unchanged.

## Implementation status (2026-12-23)

The Phase 2D implementation is present in the stacked feature branch and is being integrated into `main` through a separate reconciliation branch. Delivered scope includes:

- Canonical directed corridor locator support for platform route availability and platform route rates.
- Canonical directed corridor locator support for partner parcel rates, retaining the legacy zone-pair locator for existing rows.
- Shared canonical State/LGA corridor resolution with effective LGA membership and service-availability checks.
- Customer partner quote assessment, admin partner-rate authoring, quote snapshots, and acceptance-time revalidation using canonical geography.
- Hub-assisted LGA tariffs and independent LGA-scoped driver payout rules (Phase 2F, PR #463).
- Additive migrations only; no legacy rate backfill or inferred mapping.

The reconciliation branch passed the full backend regression suite (1,601 passed, 22 skipped, zero failed), application topology (43 passed, zero unresolved relative imports), Prisma schema/client generation, OpenAPI validation, disposable PostgreSQL migration application, migration-history checks, all 811 Nigeria crosswalk dry-run checks, and API/PostgreSQL integrity tests. The PR remains draft pending final review. No production migration, data backfill or deployment has occurred. Production rollout remains a separate reviewed operation requiring a fresh `REVIEWED_SCOPED` read-only preflight, explicit approval and recorded safeguards.
