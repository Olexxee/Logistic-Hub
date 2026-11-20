# Package category contract audit

**Audit date:** 2026-11-20  
**Scope:** customer bookings, integration quotes, partner rate cards, platform route tariffs, hub-assisted operational tariffs, and driver payout rules.  
**Status:** audit completed; first-release category contract implemented on the companion feature branch. No Prisma enum or production-data changes.

## Executive finding

The backend does not currently enforce a canonical package-category vocabulary. Category values are persisted and compared as strings. The customer frontend exposes a six-value list, while administrative pricing screens accept arbitrary text. Existing automated fixtures also use values outside the customer list and vary in casing.

This is not merely a UI consistency issue: category equality is part of tariff selection. A mismatch can produce a false `NO_COVERAGE` result or leave a configured tariff unreachable.

## Current contracts observed

| Surface | Current contract | Risk |
|---|---|---|
| Customer booking frontend | `documents`, `clothing`, `electronics`, `food`, `fragile`, `other` | This is the only explicit customer-facing list found in the inspected frontend. |
| Customer booking backend | Trimmed string, 1–80 characters | Backend accepts values the frontend does not. |
| Integration quote backend | Trimmed string, 2–80 characters | Integrators can submit arbitrary values. |
| Platform route tariff admin | Trimmed string, 2–80 characters | Admin can create a tariff for a category customers cannot submit. |
| Partner rate admin | Trimmed string, 2–80 characters | Partner rates can use a different spelling or category. |
| Platform operational tariff admin | Trimmed string, 2–80 characters | Hub-assisted tariffs can diverge from booking package categories. |
| Driver payout rules | Trimmed string, 1–80 characters | Payout matching has the same mismatch risk. |

Prisma stores these values as `String` in `ParcelBooking.parcelCategory`, `ParcelBookingPackage.packageCategory`, `IntegrationQuotePackage.packageCategory`, `PartnerRate.parcelCategory`, `PartnerHubServiceRate.packageCategory`, `PlatformRouteRate.parcelCategory`, `PlatformOperationalTariff.parcelCategory`, and `PlatformDriverPayoutRule.parcelCategory`.

## Evidence of vocabulary drift

The inspected customer UI/schema use lowercase slugs such as `electronics` and `documents`.

Backend tests also use:
- `box` and `carton` in partner and platform route tariff assessment fixtures;
- `BOX` in partner-pricing integrity fixtures;
- `DOCUMENT` in hub-assisted operational quote fixtures;
- `STANDARD` in platform route validator fixtures.

These are test fixtures, not proof that the same values exist in production. A production data inventory is still required before any migration or normalization is approved.

## Assessment path

- Customer booking package schema accepts an arbitrary trimmed string at the backend boundary.
- Integration quote package schema also accepts an arbitrary trimmed string.
- The shared platform route tariff assessor trims the incoming value and queries tariffs using exact equality against that trimmed string.
- The shared END_TO_END partner assessor does the same exact category comparison against partner rates.
- Admin pricing validators accept arbitrary strings; the customer route-pricing and hub-assisted pricing screens expose free-text category inputs.
- No shared category registry, canonicalization function, alias table, or database constraint was found in the inspected paths.

Trimming is not canonicalization. It does not reconcile case, synonyms, singular/plural forms, or different category concepts.

## Domain modelling concern

The customer list currently mixes different kinds of information:

- `documents`, `clothing`, and `electronics` describe contents;
- `food` describes contents but may also imply perishability or regulatory constraints;
- `fragile` describes a handling requirement, not a mutually exclusive contents category;
- `other` is a catch-all.

A package can be both electronics and fragile. Treating those as mutually exclusive categories loses information and can make pricing and operational eligibility depend on an arbitrary choice.

## Recommended contract direction

Do not convert the existing string columns directly to a Prisma enum yet.

Before enforcing a taxonomy:

1. Define a stable, versioned package-contents category registry with machine identifiers (initially compatible with the customer slugs where semantics are sound).
2. Model handling requirements separately from contents category (for example, fragile handling); do not make `fragile` a mutually exclusive contents category.
3. Decide explicitly whether food is supported in the current service and what restrictions/temperature-control capabilities are required. Do not imply serviceability merely by exposing a category.
4. Decide how `other` is priced: either a deliberately supported generic tariff category or a non-quotable/manual-review category. Do not silently map it to another class.
5. Provide a controlled legacy-alias mapping only after production values have been inventoried. Canonicalize at request boundaries and persist canonical identifiers; preserve original declared descriptions separately where needed.
6. Make customer, integration, partner-rate, platform-route, hub-assisted, and driver-payout validation consume the same registry. Admin screens should select from the registry rather than accept free text.
7. Add tests for alias normalization, invalid values, legacy records, category/handling combinations, and identical assessment outcomes across customer and integration flows.

## Migration-safe implementation sequence

1. **Inventory:** query production and staging distinct values and counts across all category-bearing columns; include active and retired pricing records. This requires read-only DB access and is not performed by this audit.
2. **Taxonomy decision:** approve contents categories, handling attributes, food eligibility, and `other` behavior.
3. **Compatibility layer:** add a shared registry/normalizer and alias map; initially run in observe/diagnostic mode to identify values that do not map.
4. **API enforcement:** validate customer and integration inputs against canonical identifiers; retain an explicit compatibility window for known legacy aliases.
5. **Admin enforcement:** replace free-text category fields with registry-backed selectors.
6. **Data migration:** normalize existing records only after a reviewed mapping report; do not rewrite historical quote/booking snapshots without an explicit audit-preserving strategy.
7. **Database hardening:** consider enum or foreign-key-backed category records only after the taxonomy is stable and all writers have migrated.

## Non-goals

- No automatic remapping of existing production values.
- No database enum migration in this phase.
- No change to weight bands, dimensions, route topology, or tariff arithmetic.
- No conflation of category, handling instructions, prohibited-item policy, and operational capability.

## Files inspected

- `prisma/schema.prisma` (confirmed no enum or data migration is required for this phase)
- `src/shared/domain/package-categories.js`
- `src/modules/parcels/parcel-bookings.schemas.js`
- `src/modules/parcels/parcel-bookings.validators.js`
- `src/modules/parcels/parcel-bookings.service.js`
- `src/modules/integrations/integration-quote.validators.js`
- `src/modules/integrations/integration-quote.service.js`
- `src/modules/platform-route-pricing/platform-route-pricing.validators.js`
- `src/modules/platform-route-pricing/platform-route-tariff-assessment.service.js`
- `src/modules/partner-pricing/partner-pricing.admin.validators.js`
- `src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js`
- `src/modules/platform-operational-pricing/platform-operational-tariff.validators.js`
- `src/modules/platform-operational-pricing/platform-driver-payout.validators.js`
- `src/features/parcel-bookings/pages/NewBookingPage.tsx` in `Olexxee/logistic-frontend`
- `src/features/parcel-bookings/schemas/parcel-booking.schema.ts` in `Olexxee/logistic-frontend`
- `src/features/admin/pages/AdminPlatformRoutePricingPage.tsx` in `Olexxee/logistic-frontend`
- `src/features/admin/components/AdminHubAssistedOperationalPricingPanel.tsx` in `Olexxee/logistic-frontend`
- `src/features/admin/pages/AdminPartnerCommercialPage.tsx` in `Olexxee/logistic-frontend`


## Implemented first-release contract

The initial-release policy was approved and implemented on the feature branch:

- Accepted contents identifiers: `documents`, `clothing`, `electronics`, and `other`.
- `food` is unsupported for new parcel bookings, integration quote requests, and new parcel tariff/rate configuration.
- `fragile` is not a contents category. Customers can currently describe handling needs in the existing booking-level `handlingInstructions` field; a structured, package-level handling-requirement field is **not** part of this change and remains a separate follow-up because it requires a persisted data contract across booking, integration, operations, and assessment.
- `other` is an ordinary explicit category. It does not wildcard-match other categories; route and partner assessors continue to require an exact category match.
- A shared backend registry now drives customer booking, integration quote, platform route tariff, hub-assisted tariff, driver payout, and parcel partner-rate validation. Direct assessment services also reject categories outside that registry.
- Customer booking, platform route tariff, hub-assisted tariff, and partner commercial admin screens use the same four category choices. Free-text parcel category entry has been removed from those creation forms.
- Existing database values and historical snapshots are not rewritten. Read-only category filters retain their ability to query legacy strings where applicable. New quote assessment does not silently alias or reinterpret legacy values.
- No Prisma enum, database migration, or production data mutation was introduced.

**Compatibility consequence:** historical bookings/rates with values such as `BOX`, `STANDARD`, or other unregistered strings remain readable, but they are not silently normalized into the new taxonomy for new pricing assessments. A production/staging distinct-value inventory and reviewed mapping report are still required before any legacy normalization is considered.
