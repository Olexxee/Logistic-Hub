# Service Activation and Commercial Readiness Separation

**Status:** Phase 0 implementation  
**Branch:** `fix/service-activation-pricing-separation`  
**Scope:** Backend State-region activation, LGA-service activation, and readiness reporting.

## Ownership rules

- State service-region activation is a geography lifecycle operation. It requires an active canonical State/country and passes the existing State-region uniqueness/consolidation safeguards.
- Region activation does not require a service to be enabled, a route to exist, a corridor tariff, a ride fare, driver coverage, a hub or partner capacity.
- LGA-service activation requires an active State region, active State/country, explicit LGA membership, and an effective availability window.
- LGA-service activation does not require a State-level `PricingRule`.
- Quote assessment remains responsible for requiring the applicable customer price, partner rate or operational tariff for the selected service and route mode.
- Dispatch remains responsible for execution eligibility.

## Phase 0 changes

1. Removed the `PASSENGER_RIDE` `PricingRule` prerequisite from State-level service availability activation.
2. Removed the same pricing prerequisite from LGA-service activation.
3. Region activation readiness no longer treats missing service availability as a geographic activation blocker.
4. Readiness still reports existing commercial pricing configuration separately; the presence or absence of a price no longer changes region activation readiness.
5. Readiness now loads explicit `ServiceZoneLga` memberships and their `LgaServiceAvailability` records. For the requested service type it reports per-LGA enabled/effective/readiness state and aggregate selected, enabled, ready and blocked LGA counts.
6. Existing route pricing, route availability, fare assessment, partner rates, operational tariffs and quote acceptance behavior are not changed in this phase.

## Readiness response additions

Each State-region readiness item now includes:

- `lgaServiceReadiness[]`: selected LGA identity, requested service type, whether the service is enabled, whether its effective window is active, readiness and blockers.
- `lgaServiceSummary`: selected, enabled, ready and blocked LGA counts.

The top-level summary adds `totalSelectedLgas`, `serviceReadyLgas` and `blockedLgas`.

The existing zone-level readiness fields remain for API compatibility. They are not a substitute for per-LGA route/commercial/dispatch readiness. The admin readiness UI must be updated in a later frontend phase to render the LGA breakdown and stop presenting a State-wide aggregate as complete booking readiness.

## Explicitly not changed

- No Prisma schema or migration.
- No production SQL, seed or data mutation.
- No corridor pricing model or route availability key changes.
- No quote or booking pricing behavior.
- No changes to partner rate cards, hub operational tariffs or driver payout rules.
- No deletion or conversion of legacy State-level `PricingRule` rows.
- No claim that a service is quote-ready merely because its LGA service is enabled.

## Required next phases

1. Frontend readiness page: display LGA-level service status and independent commercial/route/execution statuses.
2. Corridor model design and implementation: canonical directed LGA-to-LGA and State-to-State endpoints, explicit State fallback policy, directionality and immutable quote provenance.
3. Quote/readiness integration: evaluate exact route availability, applicable pricing authority and execution readiness for a concrete request.
4. Compatibility retirement: preserve old ServiceZone references and historical quote snapshots until audited migration/replay checks pass.

## Regression requirements

- State region activation succeeds with no enabled services.
- State region activation succeeds without a Passenger Ride fare rule.
- LGA Passenger Ride activation succeeds without a State-level fare rule when region, State/country, membership and effective availability are valid.
- Missing or ineffective LGA service availability remains blocked in LGA readiness.
- An unselected LGA cannot receive a service activation.
- LGA readiness distinguishes two LGAs in the same State when only one has the requested service enabled.
- Missing fare configuration is reported as commercial configuration state and must still block a Passenger Ride quote where that fare is required.
- Parcel corridor pricing, route availability, partner pricing, hub operational tariffs and driver payout behavior remain unchanged by this phase.
