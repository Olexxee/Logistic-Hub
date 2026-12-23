# Canonical Pricing Administration and Readiness — Phase 2G

**Status:** Complete, merged and deployed (23 December 2026).
**Depends on:** Canonical directed corridor resolver and pricing (Phases 2B–2F).
**Change boundary:** Admin APIs/UI and read-only readiness aggregation. No Prisma schema or migration changes.
**Backend PR:** [#466](https://github.com/Olexxee/Logistic-Hub/pull/466), merged commit `6ab71d121fcaf305529cb865532a79b54f5cf6ab`.
**Frontend PR:** [#186](https://github.com/Olexxee/logistic-frontend/pull/186), merged; current frontend main includes follow-up commit `8af741803a63ca251111545a1546dd9bc7d49720`.
**Deployment evidence:** Backend Render deployment `dep-dclsfi7f3r2c73ck1l00` reported `live`; frontend Vercel deployment `dpl_CYRzDBSEtmbXvDtNvJ2vvuG6QrDM` reported `READY`.

## Objective

Expose the canonical State/LGA pricing capabilities through the admin interface and report route configuration without collapsing geography, serviceability, commercial pricing and dispatch capacity into one activation gate.

## Delivered scope

### Platform direct parcel tariffs

- New platform tariffs are authored against an existing `GeographicCorridor` ID.
- Directed corridor identity is explicit. The reverse direction is a separate corridor.
- The admin editor supports the existing seven parcel weight bands (1 g–30 kg), supported package categories, NGN transport charge, platform charge, internal driver payout and effective dates.
- Draft edit, publish and retire actions retain the existing immutable-published-version lifecycle and reasoned audit behavior.
- Existing ServiceZone-pair tariffs remain visible and manageable in a separately labelled legacy register. New canonical drafts are not mixed into the legacy register.

### Route availability

- New route availability records are authored against `geographicCorridorId`.
- Availability remains independent from the GeographicCorridor policy, PlatformRouteRate, partner rate card, hub operational tariff and driver capacity.
- The UI lists every canonical corridor, including corridors with no availability record, and supports configure/edit with effective windows and audit reason.
- Legacy ServiceZone-pair availability remains available in a separate compatibility section.

### Readiness

The existing service-zone readiness response now includes `canonicalCorridors` and a `summary.canonicalCorridors` aggregate for Parcel Delivery.

Each canonical corridor reports separate dimensions:
- Corridor policy enabled/effective state and policy version.
- Explicit platform route availability and its effective window.
- Endpoint State/country geography status.
- For LGA endpoints: explicit service-region membership, ambiguity, and effective per-LGA service availability.
- Effective published platform direct tariff record count, category presence, weight-band presence and currency codes. The `platformTariffReady` signal is explicitly platform-direct-only.
- A conservative status: `BLOCKED`, `REQUIRES_LGA_RESOLUTION`, or `CONFIGURED`.

The report intentionally does **not** infer complete commercial coverage from one active platform tariff. It reports categories and bands present; it does not claim every category/weight combination is covered. This signal is not overall quote readiness: partner rate-card pricing and hub-assisted operational tariffs remain separate authorities and are not treated as covered by a PlatformRouteRate.

State-scope corridor endpoints defer exact LGA serviceability to booking-time resolution. The readiness report does not invent a State-wide serviceability result from one selected LGA.

### Service Areas copy

Passenger Ride fare configuration is described as separate commercial configuration. The UI no longer states that fare setup is a prerequisite for geographic or LGA service activation.

## Readiness is not activation

The following remain independent:
1. State-region lifecycle.
2. Explicit LGA membership.
3. Per-LGA service availability.
4. Geographic corridor policy.
5. Platform route availability.
6. Effective platform/partner/operational tariff coverage.
7. Driver and partner dispatch capacity.

A missing platform direct tariff, partner rate, hub-assisted operational tariff or driver coverage must be visible in its own commercial/dispatch assessment; it must not silently prevent State-region activation or LGA service configuration.

## Compatibility and safety

- No legacy rate, availability or quote row is rewritten or backfilled.
- Canonical and legacy locator paths remain distinct.
- Historical quote and accepted booking snapshots are not modified.
- Customer transport charge, platform charge, partner transport cost and internal driver payout remain separate commercial values.
- Readiness queries are read-only and do not mutate corridors, availability or tariffs.
- No production database write or migration is part of this phase.

## Validation targets

- Canonical LGA-to-LGA route with effective endpoint serviceability, route availability and tariff.
- Route availability enabled but no effective platform direct tariff (route configuration ready; platform tariff coverage missing).
- Missing LGA membership or disabled LGA service (fail-closed endpoint blocker).
- Disabled/expired corridor policy and missing/expired availability.
- State-scope corridor defers exact LGA serviceability.
- Legacy ServiceZone pair records remain visible in their compatibility interfaces.
- Frontend typecheck, topology audit and production build.
- Backend regression suite, repository query-shape tests and disposable PostgreSQL migration validation (no schema changes expected).

## Completion and rollout evidence

- Backend regression suite: 1,607 passed, 22 skipped, 0 failed.
- Backend topology, Prisma schema validation/client generation, OpenAPI validation, disposable PostgreSQL migration checks and isolated 811-row Nigeria crosswalk dry-run checks passed.
- Frontend topology checks, TypeScript typecheck and production build passed. The production build emitted a non-blocking chunk-size warning.
- Both repositories had zero open PRs at the Phase 2G closeout check.
- Deployment/build evidence is not equivalent to authenticated production workflow acceptance or proof of current production database state.

## Rollout boundary

Merging and deploying this phase does not create or publish commercial rates. Live pricing changes still require approved commercial inputs and the separate operational review process. No production migration is required for Phase 2G.
