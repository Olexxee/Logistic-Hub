# Driver service-specific availability

Driver service availability is a driver-controlled intent signal, stored independently for each `ServiceType`.

## Contract

- `GET /api/v1/drivers/me` includes `serviceAvailability: [{ serviceType, isAvailable, updatedAt }]`.
- `PUT /api/v1/drivers/availability/services` accepts `{ "serviceType": "PARCEL_DELIVERY", "isAvailable": true }`.
- The endpoint is authenticated and restricted to the DRIVER role. It upserts one row per driver and service.
- Changes are recorded as operational audit events attributed to the driver.

## Separation of concerns

- `DriverProfile.isOnline` remains profile-wide presence and continues to govern location publishing.
- `DriverProfile.isAvailable` and `PATCH /availability` remain a legacy global compatibility contract in this phase.
- `DriverServiceAvailability` expresses willingness to receive a particular service; it is not proof of dispatch eligibility.
- `DriverLgaCoverage` describes where a driver operates. It is not changed by this endpoint.
- Service-zone activation and service capability activation are not prerequisites for saving the driver's preference.
- Dispatch must continue to enforce service activation, exact LGA coverage, KYC/verification, vehicle capability, fresh location, and assignment constraints independently. This phase deliberately does not migrate dispatch consumers.

## Migration

Apply `20261220170000_driver_service_availability` with `npx prisma migrate deploy`. Do not use `prisma db push`. No existing availability values are backfilled because the legacy global flag cannot be reliably attributed to individual services.
