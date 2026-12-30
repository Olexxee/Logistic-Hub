# Parcel Connection-Fee Administration — Phase 2H

**Status:** Implementation in review.
**Baseline:** Backend main after PR #494.
**Scope:** Admin-only management of the existing PricingRule model for contracted Parcel Delivery connection charges.
**Schema boundary:** No Prisma schema changes or database migration.
**Production boundary:** No pricing rules are created, published or changed by this code change.

## Problem

Contracted END_TO_END Parcel Delivery assessment already selects an effective PricingRule using the origin service zone, with a global fallback. Production currently has no active Parcel Delivery rule, so the assessment returns REQUIRES_OPERATIONAL_PRICING.

The existing PlatformRouteRate model is not interchangeable: it prices platform-operated routes and has separate customer transport, platform charge and driver payout fields.

## Delivered in this phase

- Admin-only list, create-draft, update-draft and publish endpoints under /api/v1/admin/pricing-rules.
- The API is limited to PARCEL_DELIVERY and NGN connection-fee configuration.
- Fee amounts are accepted and returned as decimal strings representing integer minor units (kobo); no floating-point arithmetic. An explicit zero is valid when the approved commercial policy is a waived connection fee.
- Drafts are inactive and versioned within their service-zone/global scope.
- Published fee values and versions are immutable. When a successor is published, the prior rule's effective window is closed at the successor's effective start and that lifecycle change is audited.
- Publication rejects overlapping effective windows for the same service type, currency and exact scope; an earlier active rule can be superseded, but an overlapping future rule blocks publication. Backdated publication is rejected so a new rule cannot retroactively rewrite a published rule's effective history.
- Global and service-zone-specific rules may coexist; the existing quote assessment gives the service-zone-specific rule precedence over the global fallback.
- Mutations require an audit reason and write operational audit events.
- OpenAPI documents the new endpoints.

## Deliberate exclusions

- No default fee is invented or seeded.
- No production PricingRule is created or published.
- No direct PlatformRouteRate is copied into PricingRule.
- No schema migration is introduced.
- This phase does not establish partner coverage. An active partner, agreement, rate card and matching corridor/category/weight rate remain independently required.
- This phase does not claim overall quote readiness or change geographic corridor activation.

## Validation

Required:
- PricingRule service and route tests.
- Prisma schema validation and client generation.
- OpenAPI and route-contract validation.
- Backend regression and application-topology checks.
- PostgreSQL integration coverage for publication overlap/concurrency before production rollout.

## Next phase

Add independent commercial-readiness diagnostics that report the platform connection-fee requirement and contracted partner coverage separately, including the exact missing category/weight bands. Then connect the admin UI to this API. Production configuration requires an explicitly approved commercial fee and partner contract/rate inputs.
