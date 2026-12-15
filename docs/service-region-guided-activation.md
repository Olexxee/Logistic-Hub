# Service Region and LGA Service Activation — current contract and target topology

**Updated:** 15 December 2026  
**Audited source revision:** `9004cdd66c41c9949a060756cceab8760895ba2b`  
**Status:** Current implementation documented; target architecture not yet implemented.

## 1. Target domain boundary

A State-level service region is the geographic/administrative container. It must be independently activatable without requiring services, drivers, hubs, routes or pricing.

After region activation, an administrator explicitly selects the LGAs to include. Services are then activated independently for each selected LGA. A single LGA can support multiple services, and different LGAs in the same State can support different service combinations.

The existing `ServiceZone` can remain the stable compatibility identity for a State region during the transition. Do not introduce a second region table or repurpose existing service-zone IDs without a separate ownership and FK audit.

## 2. Current implementation (as-is)

The current main revision does not yet implement the target flow:

- The create API accepts State ID, code, name and optional service availability; it does not accept LGA IDs.
- The create service always writes `lgaId: null`, `coverageScope: STATE_WIDE`, `boundaryGeoJson: null`, and `isActive: false`.
- The frontend says every LGA in the State is automatically included and requires at least one service before region creation.
- `ServiceAvailability` is unique by `[serviceZoneId, serviceType]`; it is not LGA-specific.
- Region activation rejects a region with no enabled service (`SERVICE_AVAILABILITY_REQUIRED`).
- Activation also requires effective service availability and, for service types selected by `serviceRequiresZonePricing`, effective `PricingRule` configuration.
- The current activation helper reports `boundaryStatus: NOT_REQUIRED`; older documentation that claims canonical geometry containment is currently enforced during this status mutation is stale.
- `ServiceZoneLga` exists in the schema, but its existence does not make the admin flow, booking resolver, driver coverage or route endpoints LGA-aware.

## 3. Required target lifecycle

1. **Create and activate region:** select State, create region, validate region identity and authorization, activate it. No service selection is required.
2. **Select LGAs:** add one or more LGAs belonging to the region's State. Membership is an explicit coverage decision and must be audited.
3. **Activate services per LGA:** select one or more service types for each selected LGA. Save each LGA-service activation independently with effective schedule and service-specific configuration.
4. **Assign drivers:** assign driver coverage to one or more active LGA-service combinations. Driver KYC, documents, vehicle approval and capability grants remain independent.
5. **Configure routes and pricing:** configure directed route availability and the relevant pricing authority separately. Pricing is validated when a quote/booking consumes it.
6. **Execute operations:** booking resolution, hub selection, driver/partner dispatch and delivery execution resolve to the selected LGA-service endpoints and enforce their own runtime prerequisites.

## 4. Ownership boundaries

| Aggregate | Owns | Must not own |
|---|---|---|
| Service Region (`ServiceZone` compatibility identity) | State identity, region lifecycle | Service activation, drivers, hubs, route rates |
| Region-LGA membership (`ServiceZoneLga`) | Explicit State-consistent LGA selection | Service enablement |
| LGA Service Activation (new logical aggregate) | LGA + service type + enabled state + effective window + config | Driver identity/KYC, route price |
| Driver Operations | Driver/vehicle verification, capabilities, coverage, availability | Region lifecycle |
| Route Availability | Directed LGA-service endpoint pair and effective window | Region lifecycle or pricing |
| Pricing | Customer route price, partner cost, operational tariff, driver payout | Geographic activation |
| Hub Operations | Physical hub, operator, capacity, custody and intake | Region/service activation lifecycle |
| Booking / Delivery Execution | Immutable endpoint and commercial snapshots, status and custody | Mutating current region membership |

## 5. Current source constraints that must be resolved

### 5.1 Selected-LGA resolver correctness

`resolveServiceZoneForAdministrativeLocation` currently returns the only zone in a State without checking selected-LGA membership. Parcel and ride booking assessment use this resolver. Before enabling LGA-specific service, resolution must:
1. resolve canonical State and LGA;
2. require the region to include that LGA;
3. resolve an active service activation for the requested service in that LGA;
4. fail closed when no exact activation exists;
5. preserve the resolved region ID and LGA/service identity in the booking snapshot.

### 5.2 Service availability granularity

Current `ServiceAvailability` is unique on region + service. It cannot represent a service enabled in one LGA and disabled in another. Add a per-LGA service activation aggregate; do not overload JSON config or duplicate the State region per service.

### 5.3 Driver coverage granularity

Current `DriverCoverage` is unique on driver + region + service. It must move to the LGA-service activation level. Dispatch must still enforce capability, KYC, documents, vehicle eligibility, location freshness, pickup radius, driver availability and assignment constraints.

### 5.4 Routes, pricing and hubs

Current route availability/rates and partner rates use directed region pairs. HubPoint/HubApplication require region IDs. DeliveryLeg stores region endpoint IDs. These are compatibility references; migration to precise LGA-service endpoints must be additive and must preserve historical bookings, accepted quotes and delivery legs.

### 5.5 Pricing must not block region activation

The current activation helper has a pricing prerequisite for some service types. Remove that prerequisite from geographic region activation and LGA service activation unless a service-specific legal/operational rule genuinely requires a local tariff at activation time. Keep quote-time checks authoritative: a quote cannot be issued or accepted without the applicable price for its selected route mode.

## 6. Proposed logical data shape (not deployed schema)

- Keep `ServiceZone` as the State region.
- Use `ServiceZoneLga` as explicit selected-LGA membership.
- Add a per-membership service record such as `ServiceZoneLgaService`, unique on membership + service type.
- Reference that activation from driver coverage and new route endpoint records.
- Add LGA identity to hubs and preserve their existing region FK for compatibility.
- Add resolved LGA/service activation references to new bookings and delivery legs while preserving existing region FKs and immutable snapshots.

Names are provisional. Final schema design depends on the completed FK/read/write inventory and migration rehearsal.

## 7. Activation/readiness rule separation

| Check | Region activation | LGA membership | LGA service activation | Quote / dispatch |
|---|---:|---:|---:|---:|
| State exists and is valid | Yes | — | Via region | Revalidate |
| LGA belongs to State | No | Yes | Via membership | Revalidate |
| LGA selected in region | No | Yes | Yes | Yes |
| Service enabled/effective | No | No | Yes | Yes |
| Driver coverage | No | No | No | Dispatch only |
| Driver/vehicle capability and KYC | No | No | No | Dispatch only |
| Hub readiness | No | No | No | Hub-assisted route only |
| Directed route availability | No | No | No | Route/quote/dispatch as applicable |
| Pricing/tariff | No | No | No | Quote/commitment as applicable |

Region activation may still enforce State identity, authorization, duplicate-region integrity and any explicitly chosen region-level geography policy. The current implementation's boundary validation behaviour must be reconciled with the intended geographic model before code changes.

## 8. Safe implementation sequence

1. Complete the remaining read/write consumer audit, especially hub intake/custody, partner execution, ride dispatch, integrations and frontend consumers.
2. Finalize service endpoint and activation ownership contracts.
3. Additive schema design and disposable PostgreSQL migration rehearsal.
4. Region activation decoupling and explicit LGA selection UI/API.
5. Per-LGA multi-service activation API/UI and readiness.
6. Booking resolver and booking snapshot updates.
7. Driver coverage and dispatch migration.
8. Route, pricing and hub endpoint migration.
9. Production read-only reference inventory, approved backfill, compatibility period, and only then legacy retirement.

No production mutation, migration or deployment is authorized by this documentation update.

## 9. Deferred reliability work

The reported Prisma `P2024` connection-pool timeout and `P2028` transaction-lifecycle error are a separate reliability workstream. They are not part of this topology change and remain deferred.
