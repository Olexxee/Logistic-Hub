# Driver service-specific availability

Driver service availability is a driver-controlled intent signal, stored independently for each `ServiceType`.

## Contract

- `GET /api/v1/drivers/me` includes `serviceAvailability: [{ serviceType, isAvailable, updatedAt }]`.
- `PUT /api/v1/drivers/availability/services` accepts `{ "serviceType": "PARCEL_DELIVERY", "isAvailable": true }`.
- The endpoint is authenticated and restricted to the DRIVER role. It upserts one row per driver and service.
- Changes are recorded as operational audit events attributed to the driver.

## Separation of concerns

- `DriverProfile.isOnline` remains profile-wide presence and continues to govern location publishing.
- `DriverProfile.isAvailable` and `PATCH /availability` remain a legacy compatibility contract for older clients. Dispatch no longer treats this global flag as a service eligibility signal or mutates it to reserve work.
- `DriverServiceAvailability` expresses willingness to receive a particular service; it is not proof of dispatch eligibility.
- `DriverLgaCoverage` describes where a driver operates. It is not changed by this endpoint.
- Legacy `DriverCoverage` rows are no longer a driver-geography prerequisite for parcel, ride, local-pickup, final-mile, or recovery eligibility. They are not used as a substitute for canonical LGA coverage. Existing rows are retained; this change does not migrate, delete, or backfill them.
- Service-zone activation and service availability remain separate booking/leg constraints and must be enforced by their owning workflows. This driver-geography change does not activate a service zone, enable a service capability, or authorize an otherwise unsupported route.
- Service-zone activation and service capability activation are not prerequisites for saving the driver's preference.
- Dispatch candidate selection and transactional reservation require an explicit `DriverServiceAvailability` row with `isAvailable: true` for the requested service and enabled `DriverLgaCoverage` for every distinct LGA endpoint operated by that driver. Missing endpoint LGA identity fails closed.
- Parcel direct matching and passenger-ride matching require both booking endpoint LGAs. Driver-operated `LOCAL_PICKUP` legs require the booking pickup LGA; `FINAL_MILE` legs require the booking destination LGA. Partner-operated and hub-transfer legs are not converted into driver execution.
- These driver-side checks remain independent of service-zone/service-capability activation, KYC/verification, vehicle capability, fresh location, and active-assignment constraints. Reservation rechecks the driver-side preference and coverage within the transaction; candidate discovery alone is not authoritative.
- Administrator-selected local executors for hub-assisted legs use the same rules during candidate assessment and immutable execution-snapshot selection. A selected driver cannot be released to hub dispatch if the requested parcel-service preference or required LGA coverage is missing or revoked.

## Migration

Apply `20261220170000_driver_service_availability` with `npx prisma migrate deploy`. Do not use `prisma db push`. No existing availability values are backfilled because the legacy global flag cannot be reliably attributed to individual services.
