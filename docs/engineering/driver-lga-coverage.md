# Driver LGA coverage

**Phase:** B — driver coverage separation  
**Production impact:** None until the migration is deliberately deployed.

## Contract

Driver operating coverage is independent configuration keyed by `driverProfileId + lgaId + serviceType`. It records where a driver is configured to operate for a service. It does not assert that the State region is active, that the service is enabled in the LGA, or that the driver is currently eligible for dispatch.

## API

Admin mutation: `PUT /api/v1/drivers/admin/lga-coverage`.

Required body: `driverProfileId`, `lgaId`, `serviceType`, `isEnabled`, and an auditable `reason` (10–500 characters).

The endpoint validates that the driver profile and canonical LGA exist. It deliberately does not query ServiceZone activation or LGA service availability. Changes are serialized and recorded in the operational audit log.

The driver profile response exposes `lgaCoverage` alongside legacy `coverage`; the legacy zone-based model is not removed or silently converted.

## Migration and compatibility

The migration creates `driver_lga_coverage` with a unique key for driver/LGA/service, indexes for filtering, and foreign keys to driver profiles and canonical LGAs. No existing `driver_coverage` rows are migrated.

No dispatch consumer, availability behavior, assignment state, route pricing, payment or financial workflow changes in this phase.

## Next dependency

Service-specific driver availability and dispatch migration remain separate phases. Dispatch must check LGA service activation and driver LGA coverage as two independent predicates. Until that dispatch phase is deployed, this table is configuration data and is not yet used to make assignment decisions.
