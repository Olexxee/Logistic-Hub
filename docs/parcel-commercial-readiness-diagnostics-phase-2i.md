# Parcel Commercial Readiness Diagnostics — Phase 2I

**Status:** Implementation in review.
**Baseline:** Main after PR #495.
**Scope:** Read-only admin diagnostics for an existing Parcel Delivery booking.
**Schema boundary:** No Prisma schema changes or migration.
**Production boundary:** No pricing, partner, agreement, rate-card or rate records are created or changed.

## Endpoint

`GET /api/v1/admin/commercial-readiness/parcel-bookings/:bookingId`

Platform ADMIN only. The assessment reads the saved booking and package details, then reports the commercial prerequisites independently.

## Diagnostic dimensions

- **Platform connection fee:** effective Parcel Delivery NGN PricingRule for the booking's origin service zone, falling back to a global rule. Returns rule ID, version, scope, effective dates and minor-unit fee. If only a future rule exists, it is reported as NOT_YET_EFFECTIVE with its effective window; it does not unblock quoting.
- **Route:** canonical directed geographic corridor and endpoint service-zone membership when canonical State/LGA IDs are present; otherwise uses the saved legacy service-zone pair.
- **Partner onboarding:** count of active, verified partners.
- **Agreement:** count of active, in-date agreements in the booking currency belonging to active, verified partners.
- **Rate card:** count of active, in-date rate cards under eligible agreements.
- **Package coverage:** per-package category, weight and dimension match against active partner rates, plus whether one single rate card covers every package without ambiguous matches. Unsupported categories, missing weight, absent matches and overlapping rate bands within one rate card are reported distinctly. Multiple eligible partners remain separate quote options and are not incorrectly treated as an ambiguity.

## Safety and interpretation

- Read-only: no audit events, writes, publication, quote creation, payment calls or provider calls.
- Does not infer or invent commercial fees.
- Does not treat a configured platform route tariff as a contracted partner rate.
- Inventory counts are separated from route-matching counts. An active verified partner existing somewhere in the system does not prove that the partner can serve this booking.
- A route or canonical endpoint blocker is reported separately from missing connection-fee and partner commercial configuration.
- A booking is READY only when the fee is effective, the route is resolved, and at least one eligible partner rate card covers every package exactly once.
- The assessment is a point-in-time operational diagnostic, not a reservation or guarantee that capacity remains available after the response.

## Validation required

- Service tests for independent blocker reporting, global fallback, origin-zone precedence, package matching and missing booking.
- Route tests for ADMIN-only access.
- Permission inventory, backend regression, Prisma validation and topology checks.
- PostgreSQL integration coverage for canonical corridor and multi-package cases before production rollout.

## Next step

Connect the admin UI to the read-only endpoint. Use its blockers to guide partner onboarding and commercial setup. Do not publish a production connection fee or partner rate until the commercial values and contracts are approved.
