# ADM-10G — Reasoned public hub service settings

## Scope

Admin changes to customer-facing parcel hub visibility and service options require a mandatory audit reason of 5–1000 trimmed characters.

## Contract

`PUT /api/v1/hub-points/admin/:hubPointId/public-service` requires the existing settings:
- `isDiscoverable`, `acceptsDropOff`, `supportsCollection`
- Optional customer instructions, public notice and temporary-unavailability window/notice.
- `reason` (5–1000 trimmed characters).

## Integrity and semantics

- The validator rejects missing, short and overlong reasons.
- The service removes the reason from the `HubPublicService` upsert payload.
- The reason is written to the `HUB_PUBLIC_SERVICE_UPDATED` audit event in the same serializable transaction as the upsert.
- This setting controls customer-facing discoverability and actions only. It does not activate a hub, change its operational lifecycle, create service coverage or bypass booking-time serviceability.
- OpenAPI request requirements match runtime validation.

## Verification

Regression tests cover required/meaningful reason validation, audit persistence and exclusion of the reason from the settings row. Test execution and API/OpenAPI validation remain outstanding.
