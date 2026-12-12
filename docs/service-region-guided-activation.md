# Service Region Activation — backend readiness contract

## Domain boundary

The existing `ServiceZone` aggregate remains the operational service-region record. This phase does not introduce a duplicate Region model. A region can be State-wide or cover a selected set of LGAs, and one region can expose multiple service types.

## Readiness dimensions

`GET /api/v1/service-zones/admin/readiness?serviceType=...` keeps its service-specific assessment for booking/readiness diagnostics and now also returns `activationReadiness` for the actual zone activation decision.

The activation assessment covers every enabled service type on the zone:

1. Parent State and country are active.
2. The saved service-zone geometry exists and is valid.
3. At least one service type is enabled.
4. Every enabled service has an effective availability window.
5. Every enabled non-parcel service has effective pricing.
6. Every enabled parcel service is contained by the canonical State/LGA geometry and has no blocking overlap.
7. Every enabled service is checked against active zones offering that same service, including the existing permitted nested-zone policy and canonical validity of overlapping nested parcel zones.

`zoneActivationReady` is true only when the aggregate activation assessment passes. The `activationReadiness.services` array identifies each enabled service and its own blockers. The top-level `blockers` array remains scoped to the requested `serviceType` for service-specific booking diagnostics.

## Separate operational work

- Parcel corridor availability and tariffs are reported independently and are not prerequisites for activating the geographic service zone.
- Driver coverage, hubs and dispatch readiness are reported independently and are not prerequisites for geographic zone activation.
- A region being activated does not automatically create route tariffs, driver coverage or hubs.

## Admin workflow

1. Select parent State and coverage scope.
2. Select one or more LGAs when using `SELECTED_LGAS`.
3. Save the actual service-zone polygon.
4. Configure each service type and its effective availability.
5. Resolve all aggregate activation blockers.
6. Review the final server readiness summary and explicitly confirm activation.
7. Complete corridor tariff and dispatch setup as separate operational tasks.

Configuration changes never activate a zone. The existing status mutation re-runs authoritative checks inside its transaction and writes the activation audit event.

## Safety

- No automatic activation.
- No changes to Delyx or Emerson configuration.
- No geometry clipping or replacement.
- No mapping approvals or boundary attestation.
- No production database writes or migrations in this phase.
