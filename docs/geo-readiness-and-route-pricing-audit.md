# Geographic Readiness and Corridor Pricing Audit

**Audit date:** 2026-12-21  
**Scope:** Backend pricing, route planning, geographic/service activation, readiness reporting, admin workflows, and a read-only production configuration inventory.  
**Change class:** Documentation only. No application code, Prisma schema, migration, SQL write, or production data mutation was performed.

## 1. Executive finding

The service-region transition has moved the operational service model toward State regions with explicit LGA membership and per-LGA service availability. Corridor pricing, route availability, partner rates, route planning, and the consolidated readiness report still use State-level `ServiceZone` identities as their geographic endpoints.

That is not a harmless implementation detail. One State region can contain multiple selected LGAs, but a pair of LGA endpoints inside the same State resolves to the same `ServiceZone` ID. The current directed route pricing and route availability contracts require two distinct service-zone IDs. Consequently, the current model cannot express a distinct Ife Central → Osogbo corridor even though both LGAs are selected and Parcel Delivery is enabled in both.

Cross-State zone pairs can be stored by some of the legacy rate models, but the route planner does not use the direct `PlatformRouteRate` path for its normal cross-State topology. It resolves a hub-assisted route when eligible hubs exist, otherwise an end-to-end partner route. Those paths consume operational tariffs or partner rate cards, which are also still zone/hub keyed rather than LGA-service-endpoint keyed.

**Conclusion:** service activation geography and commercial route geography have not been brought onto the same endpoint identity. Do not solve this by reusing State service zones as pricing zones or by making a State-wide price silently apply to every LGA pair.

## 2. Production configuration snapshot

Read-only queries were run against the connected production database on 2026-12-21. The inventory is a configuration snapshot, not proof that a customer booking can complete.

| Record family | Production count |
|---|---:|
| States | 37 |
| LGAs | 774 |
| Service regions (`service_zones`) | 1 |
| Region-LGA memberships (`service_zone_lgas`) | 2 |
| LGA service availability rows | 8 |
| State/service availability rows | 1 |
| Platform route rates | 0 |
| Platform route availability | 0 |
| Platform operational tariffs | 0 |
| Platform operational tariff availability | 0 |
| Legacy pricing rules | 0 |
| Partner rates | 0 |
| Partner agreements | 0 |
| Hub points | 0 |

The one active Osun service region currently contains **Ife Central** and **Osogbo**. Both LGAs have Parcel Delivery and Hub Point availability enabled. Passenger Ride and Business Logistics are disabled in both LGAs. The legacy State-level Parcel Delivery availability row is also enabled.

No customer-facing corridor tariff, route availability, operational tariff, partner rate, partner agreement, or hub point is configured in production. This means the production database currently has no configured commercial route coverage to validate. Do not create sample production rates as part of this audit.

## 3. Current implementation findings

### 3.1 Directed platform route rates are service-zone-pair keyed

`PlatformRouteRate` stores:

- `originServiceZoneId`;
- `destinationServiceZoneId`;
- service type, parcel category, weight/dimension bands and currency;
- customer transport charge, platform charge and internal driver payout;
- version, publication state and effective window.

The shared route tariff assessor requires two non-empty, distinct service-zone IDs. Route availability is keyed by the same directed zone pair and service type. Its write path loads both endpoint zones and rejects the request unless it finds two distinct rows. The admin route-pricing and route-availability pages also prevent selecting the same zone as both endpoints.

With one State region containing several selected LGAs, an intra-State LGA pair has the same origin and destination service-zone ID. The current platform route-rate and route-availability contracts therefore cannot represent that LGA-to-LGA corridor.

The admin UI reinforces the limitation: both endpoint selectors are State/service-zone selectors, not LGA-service selectors.

### 3.2 Cross-State parcel routes use different pricing authorities

The current route planner classifies a route using the endpoint service zones' State IDs:

- same-State route: `LOCAL_DIRECT`;
- cross-State route with eligible origin and destination hubs: `HUB_ASSISTED`;
- cross-State route without an eligible hub pair: `END_TO_END`.

The normal `LOCAL_DIRECT` path uses `PlatformRouteRate`. The `HUB_ASSISTED` path assesses operational tariffs for local-zone legs, hub-pair transport and hub handling. The `END_TO_END` path assesses contracted `PartnerRate` records.

`PartnerRate` is also keyed by origin and destination `ServiceZone` IDs. It requires an exact directed pair and a valid partner rate card/agreement. Its platform connection charge is resolved separately through an origin-zone or global legacy `PricingRule`.

This means a different-State pair can be represented by legacy zone IDs, but that does not make the pricing model LGA-aware. It also does not mean the direct platform route tariff is the pricing authority for every cross-State route mode.

### 3.3 Operational tariffs and driver payout rules have separate scopes

`PlatformOperationalTariff` supports local-zone, hub-pair and hub-handling scopes. It is a customer charge for the operational legs/handling consumed by a hub-assisted route. The assessor requires an already resolved hub-assisted leg plan and resolves local pickup/final-mile tariffs from a service-zone locator and interstate transport from a hub pair.

`PlatformDriverPayoutRule` is an internal driver-compensation rule scoped to a service zone and leg type. It is not a customer corridor tariff.

These commercial authorities must remain separate. A future corridor model must not collapse partner cost, customer charge, platform fee, hub handling and driver payout into one amount.

### 3.4 Route pricing boundary prerequisites conflict with State/LGA geography

The State-region route-pricing options response currently reports boundary status as `NOT_REQUIRED` and marks a State endpoint draft-eligible based on geography status. However, the platform route-pricing write service still validates saved `ServiceZone.boundaryGeoJson` when creating a draft, and route-availability enablement requires valid endpoint zone boundaries and performs zone-boundary overlap checks.

State-wide service regions created by the current service-region workflow do not require or save a service-zone polygon. The route-pricing option response and the route-pricing write path therefore disagree about whether a State endpoint needs a service-zone boundary.

For the new model, canonical State/LGA identity and explicit LGA membership should be the endpoint authority. A legacy service-zone polygon must not be an accidental prerequisite for a route between canonical administrative endpoints. If route geometry is needed for distance, ETA, or operational validation, it should be an explicitly separate route/geometry input, not a substitute for endpoint identity.

### 3.5 Passenger Ride pricing still leaks into LGA service activation

The service-zone admin service defines `PASSENGER_RIDE` as requiring a zone-level `PricingRule`. The same rule is checked when enabling a service on an LGA and is included in the readiness blockers. The error text describes State-level pricing.

That contradicts the intended ownership boundary:

- activating Passenger Ride in an LGA should establish that the service is available there;
- ride fare calculation should validate the applicable pricing policy for the actual trip when quoting/booking;
- a missing fare rule should make that trip unquotable, not prevent an administrator from activating the service in the LGA.

This does not mean ride pricing should be removed. It means the pricing check belongs in ride quote/booking readiness, not geographic or LGA-service activation. Parcel route tariffs likewise belong to the selected parcel route's quote readiness, not State-region activation.

### 3.6 Readiness still reports State/service-zone state, not LGA-service endpoint state

The current backend readiness service reads State-zone records and their legacy `ServiceAvailability` and `PricingRule` relations. Its response hardcodes `coverageScope: STATE_WIDE`, sets `lga: null`, and returns the State's LGA list. Parcel corridor metrics are aggregated around service-zone pairs. The response does not assess each persisted `ServiceZoneLga` membership and its `LgaServiceAvailability` rows as the authoritative endpoint state.

The frontend Operations Readiness page is correspondingly zone-oriented. It displays zone-level booking readiness, zone-level corridor counts and driver coverage counts. The route-pricing and route-availability pages select State/service-zone endpoints and cannot select two different LGAs within the same State.

The current readiness report is therefore not a reliable LGA-level answer to:
- whether a particular LGA is enabled for a service;
- which directed LGA corridors are enabled;
- whether every supported parcel package band has exactly one applicable tariff;
- whether the selected route mode has an eligible partner or hub topology;
- whether dispatch capacity exists for the required local legs.

A single `bookingReadyZones` or `blockedZones` count cannot safely represent all of those independent states.

### 3.7 Documentation and implementation are out of sync

The existing readiness documentation correctly states that route tariffs must not block geographic region activation. The current Passenger Ride LGA activation path nevertheless checks a legacy `PricingRule`.

The broader LGA service-capability topology audit already identifies route availability and pricing as independent commercial modules whose endpoint identity must transition away from State-zone pairs. The code and admin UI have not completed that transition.

The driver dispatch LGA-authoritative change is documented in `docs/driver-service-specific-availability.md` on the separate open PR #451 branch. PR #451 remains unmerged at the time of this audit; its CI checks were green when inspected. This pricing audit does not merge or modify that PR.

## 4. Target domain model

### 4.1 Keep these authorities separate

| Authority | Owns | Must not own |
|---|---|---|
| State service region | State lifecycle and parent administrative identity | LGA service activation, corridor price, driver capacity |
| LGA membership | Whether an LGA is included in a State service region | Service enablement or price |
| LGA service availability | Whether one service is offered in one LGA and its effective window | Directed route availability or price |
| Directed corridor availability | Whether a service may operate from endpoint A to endpoint B | Tariff, driver capacity or partner contract |
| Customer pricing | Customer charge for the selected service/route/package | Partner cost, driver payout or executor capacity |
| Partner rate card | Contracted partner transport cost and commercial terms | Geographic activation |
| Operational tariff | Customer charges for hub/local/inter-hub legs and handling | Driver payout or route availability |
| Driver payout rule | Internal driver compensation | Customer price |
| Execution readiness | Driver, vehicle, hub, partner, capacity, verification and freshness | Geographic or commercial identity |

### 4.2 Canonical directed corridor endpoints

Introduce a stable corridor identity independent of `ServiceZone` IDs. The endpoint contract should support two explicit endpoint scopes:

- `LGA`: a canonical State ID plus canonical LGA ID;
- `STATE`: a canonical State ID and no LGA ID.

The database must enforce that an LGA belongs to the State recorded on the endpoint. Invalid mixed endpoint shapes must fail at the database boundary as well as the validator/service boundary.

A directed corridor is an ordered pair of endpoints. A → B and B → A are different records. The model should support:

- LGA → LGA within the same State;
- LGA → LGA across different States;
- State → State across different States;
- an explicitly configured same-State State → State corridor when a State-wide default is intended.

Do not add mixed LGA → State or State → LGA routes until a real product use case requires them. Do not infer an endpoint from free-text address, approximate coordinates, a driver's coverage, or a legacy zone ID.

### 4.3 Explicit and auditable State-corridor fallback

An exact LGA → LGA tariff should take precedence when one exists. A State → State tariff may be used as a broader fallback only when the corridor policy explicitly allows it.

Fallback must never be silent. The quote snapshot must record:
- requested origin and destination State/LGA identities;
- resolved corridor ID and endpoint scope;
- whether the match was exact LGA scope or State-corridor fallback;
- the fallback policy/version that permitted it;
- tariff/rate source, version, currency and effective window.

Default policy should be exact-only until a State fallback has been deliberately configured and reviewed. No nearest-route or reverse-direction fallback is permitted.

### 4.4 Preserve route-mode-specific commercial authorities

Do not force all services and route modes into one tariff shape:

- Parcel local-direct pricing: customer transport charge, platform charge, package category, canonical weight/dimension band and internal driver payout.
- Parcel hub-assisted pricing: local pickup/final-mile operational tariffs, hub-pair interstate tariff, and hub handling tariff where applicable.
- Parcel end-to-end partner pricing: partner rate card/agreement and package rates, with platform connection/fee calculation separately identified.
- Passenger Ride: trip fare policy based on the ride fare model (for example base/minimum fare and distance/time components), with any corridor/state/LGA overrides explicitly scoped. Parcel weight bands do not apply.
- Business Logistics and other services: define their own price basis and quote readiness rather than assuming parcel tariff semantics.

Route availability remains separate from every pricing source. A published price does not enable a corridor; an enabled corridor does not prove a price exists; neither proves a driver, hub or partner can execute the work.

## 5. Readiness contract

Replace the single overloaded zone-ready interpretation with distinct, queryable readiness layers.

1. **Geographic readiness** — State is active; the LGA exists in that State and is selected in the region.
2. **Service endpoint readiness** — the requested service is enabled for that LGA with an effective availability window.
3. **Route readiness** — the directed corridor is explicitly enabled for the requested service and route mode.
4. **Commercial readiness** — exactly one applicable customer price or valid contracted partner option covers the requested service and package/trip facts.
5. **Execution readiness** — the chosen route mode has the required eligible drivers, vehicles, hubs or partner capacity.
6. **Quote/booking readiness** — the result of evaluating the previous layers for one concrete request and selected route mode.

The first two layers determine whether the service is available at an endpoint. They must not require a corridor tariff, a reverse route, driver coverage, a hub, or a partner agreement.

A quote must fail closed when the selected route has no enabled directed corridor or no unambiguous applicable price. Dispatch must additionally fail closed when execution eligibility is missing. Accepted quote/booking snapshots remain immutable if an administrator later changes endpoint availability, corridor availability, rate versions or fallback policy.

## 6. Required implementation sequence

### Phase 0 — Correct the existing readiness contract

- Remove the legacy `PricingRule` prerequisite from Passenger Ride LGA service activation.
- Keep ride fare validation in the ride quote/booking assessment.
- Make service activation/readiness evaluate the actual LGA membership and `LgaServiceAvailability` records.
- Keep corridor and commercial readiness as separate fields, not activation blockers.
- Reconcile the route-pricing boundary contract: canonical administrative endpoint identity must be authoritative; do not claim `NOT_REQUIRED` while the write path still requires a service-zone polygon.

### Phase 1 — Add canonical corridor identity

- Define and review the State/LGA endpoint shape, uniqueness rules, directionality and effective lifecycle.
- Add explicit directed route availability keyed to the canonical corridor and service/route mode.
- Enforce State/LGA consistency and endpoint service activation at route enablement.
- Keep route availability independent from driver/partner capacity and tariff existence.

### Phase 2 — Attach pricing authorities to corridor identity

- Add LGA-to-LGA and State-to-State scope to platform parcel rates and partner rate-card routes.
- Add explicit State-fallback policy and exact match precedence.
- Preserve distinct platform customer charge, partner transport cost, platform fee, hub handling and driver payout.
- Define the ride pricing scope separately from parcel weight-band tariffs.
- Keep operational hub-pair and handling tariffs attached to the execution legs that consume them.

### Phase 3 — Integrate route resolution and quote assessment

- Resolve canonical endpoint State/LGA identities before selecting a route.
- Select a route mode using service, corridor availability and actual hub/partner topology.
- Assess only the pricing authority permitted for that route mode.
- Persist the resolved corridor, scope/fallback provenance, route mode, rate versions and charge breakdown in the immutable quote/booking snapshot.
- Revalidate current serviceability and commercial snapshots at quote acceptance without rewriting accepted economics.

### Phase 4 — Rebuild admin pricing and readiness workflows

- Use State and LGA endpoint selectors, with a clear indication of endpoint scope.
- Make route direction and reverse-route independence explicit.
- Show corridor availability, effective price coverage, package/ride gaps, hub/partner path and execution readiness separately.
- Provide route-specific drill-down; do not label a whole State or region as ready when only one LGA or one corridor is configured.
- Avoid making administrators create every possible LGA pair by hand if an explicitly governed State-corridor fallback is acceptable. Show exactly which endpoints are covered by that fallback.

### Phase 5 — Compatibility and retirement

- Preserve existing `ServiceZone` IDs and historical booking, delivery-leg, partner-rate and quote snapshots.
- Do not rewrite accepted quotes or completed bookings.
- Do not automatically translate old zone-pair rates into LGA pairs. A State-zone pair does not identify which LGA pairs it was commercially intended to cover.
- Inventory non-production environments and all existing rate/quote references before any schema migration or retirement.
- Retire zone-pair writes only after dual-read/replay tests, historical reads and production reference audits pass.

## 7. Regression and acceptance matrix

The implementation is not complete until tests prove at least:

- Ife Central → Osogbo can be represented as a directed LGA corridor even though both LGAs belong to one State region.
- Osogbo → Ife Central is independently configurable and does not inherit the reverse tariff or availability.
- An LGA → LGA corridor across two States resolves canonical endpoint identities correctly.
- A State → State corridor can cover LGA endpoints only when an explicit fallback policy allows it.
- Exact LGA rates override State fallback deterministically and the quote snapshot records which scope was selected.
- A missing or disabled corridor is not rescued by a tariff record.
- An enabled corridor with no applicable tariff is not quote-ready.
- A tariff with overlapping weight/dimension/effective windows fails as ambiguous.
- Every package in a parcel quote matches exactly one applicable rate.
- Passenger Ride activation is not blocked by missing fare configuration, but ride quote assessment is.
- Hub-assisted routes require the operational tariffs for their actual local, hub-pair and handling legs.
- End-to-end partner routes require an active partner agreement/rate card for the exact corridor and package facts.
- A route with complete pricing but no eligible executor is commercially priced but not execution-ready.
- A route with execution capacity but no valid price is not quote-ready.
- Accepted commercial snapshots remain unchanged after endpoint, availability, tariff or fallback-policy changes.

## 8. Audit evidence and limitations

Source paths reviewed:

- `prisma/schema.prisma` — `PricingRule`, `PartnerRate`, `PlatformRouteRate`, `PlatformDriverPayoutRule`, `PlatformOperationalTariff`.
- `src/modules/platform-route-pricing/platform-route-pricing.service.js`.
- `src/modules/platform-route-pricing/platform-route-tariff-assessment.service.js`.
- `src/modules/platform-operational-pricing/platform-operational-tariff-assessment.service.js`.
- `src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js`.
- `src/modules/delivery-legs/delivery-route-planner.js`.
- `src/modules/geography/service-zones.admin.service.js`.
- `docs/engineering/quote-pricing-route-topology.md`.
- `docs/engineering/service-region-lga-service-capability-topology-audit.md`.
- Frontend `AdminPlatformRoutePricingPage.tsx`, `AdminRouteAvailabilityPage.tsx`, and `AdminOperationsReadinessPage.tsx`.

The production audit was read-only. It did not inspect every non-production database, every historical quote snapshot, all partner contract documents, or live external partner capacity. No migration, SQL write, seed, code implementation or deployment is authorized by this report.
