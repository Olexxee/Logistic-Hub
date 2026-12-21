# Canonical corridor pricing and readiness — Phase 2 audit

**Audit mode:** read-only repository audit  
**Baseline:** `feature/canonical-directed-corridors` at `6518269f2625990d3937188110791001fce1aba9`  
**Dependency:** PR #454 (canonical directed corridor persistence and administration)  
**Outcome:** pricing adapters and readiness integration are not yet implemented. No schema, production data, tariff, quote or settlement records were changed by this audit.

## 1. Executive finding

The canonical corridor is currently a geographic identity and availability record. It is not yet the lookup key used by the commercial pricing engines or the execution-readiness engine.

The existing pricing authorities still use several different locators:

| Commercial / operational authority | Current route locator | What it prices | Audit conclusion |
|---|---|---|---|
| Platform direct parcel | `originServiceZoneId + destinationServiceZoneId` in `PlatformRouteAvailability` and `PlatformRouteRate` | Customer transport, platform charge and driver payout, package category/weight bands | Must gain canonical corridor identity; retain existing monetary semantics and immutable versions. |
| Contracted partner parcel | `originServiceZoneId + destinationServiceZoneId` in `PartnerRate` and active `PartnerRateCard` / agreement | Partner transport cost; platform connection fee is resolved separately from `PricingRule` | Must gain explicit directed corridor identity. Do not convert partner rates into platform tariffs. |
| Hub-assisted local legs | `serviceZoneId + legType` in `PlatformOperationalTariff` and its availability record | Local pickup and final-mile customer charges | Service-zone IDs currently collapse selected LGAs in a State region. Local-leg pricing needs an explicit canonical locality/coverage decision; a customer corridor alone is insufficient. |
| Hub-assisted transport | `originHubPointId + destinationHubPointId` | Directed hub-to-hub customer transport tariff | Keep hub-pair identity. A State/LGA corridor must not replace actual hub-pair identity. |
| Hub handling | `hubPointId + operationType` | Per-hub handling tariff | Keep hub identity and operation type. |
| Driver payout | Service-zone / leg / package rules and tariff snapshots | Internal driver compensation | Keep separate from customer charges and partner cost. Do not infer payout as a margin from customer price. |
| Ride pricing | Separate ride fare/assessment paths; no proven canonical corridor adapter in this audit | Passenger fare | Audit as a separate service-specific workstream. Parcel package bands must never be reused. |

**Primary architectural gap:** the new `GeographicCorridor` has no relation from the existing rate/availability records, and the quote assessors do not resolve or require it. Creating/enabling a corridor therefore does not currently make any existing tariff usable through canonical LGA identity.

## 2. Verified code paths

### 2.1 Platform direct parcel

- `PlatformRouteRate` stores service-zone endpoints, service type, parcel category, canonical weight/dimension bounds, currency, customer transport charge, platform charge, driver payout, version and effective lifecycle.
- `PlatformRouteAvailability` independently stores directed service-zone availability and effective windows.
- `assessPlatformRouteTariffs()` requires distinct service-zone IDs, looks up availability by those IDs, then queries active tariffs by the same IDs, package category, currency and effective window.
- It rejects missing or ambiguous package matches. Preserve this fail-closed behavior.
- `PlatformRoutePricingService` validates active endpoint zones and their service availability when enabling legacy zone-pair availability.

**Required change:** add a canonical-corridor-backed path for new LGA-aware quotes. Preserve legacy zone-based rows for historical quotes and an explicitly time-bounded compatibility path. Never resolve a new LGA quote by silently trying the old zone pair.

### 2.2 Contracted partner parcel

- `PartnerRate` is keyed by service-zone pair, service type and parcel category, and belongs to a versioned `PartnerRateCard` under a partner agreement.
- `assessEndToEndPartnerRates()` selects active rates by the service-zone pair and separately resolves a `PricingRule` connection fee (zone-specific first, then global).
- The resulting candidate snapshots partner agreement, partner/rate-card versions, partner rate IDs, per-package rates and totals.
- The partner rate is a partner commercial obligation; it is not interchangeable with a platform direct tariff.

**Required change:** add a canonical directed corridor association to partner rate rows or introduce an explicit corridor-scoped partner-rate record. The selected approach must preserve partner agreement, rate-card versioning, currency, package bands, and the separately assessed platform connection fee. The connection-fee scope requires its own decision; do not assume it is the partner transport tariff.

### 2.3 Hub-assisted parcel

- Route planning resolves `LOCAL_DIRECT`, `HUB_ASSISTED` or `END_TO_END` before selecting the commercial authority.
- `PlatformOperationalTariff` has three independent scopes: `LOCAL_ZONE`, `HUB_PAIR`, and `HUB_HANDLING`.
- `LOCAL_ZONE` currently locates pickup/final-mile tariffs by service-zone ID and leg type.
- `HUB_PAIR` is located by the resolved origin and destination HubPoint IDs.
- `HUB_HANDLING` is located by HubPoint ID and operation type.
- The operational tariff assessor validates contiguous leg topology, one pickup, one or more interstate legs and one final-mile leg. It snapshots tariff identity/version and per-package charges.

**Required change:** keep hub-pair and hub-handling locators unchanged. Resolve local pickup/final-mile tariffs against canonical locality or an explicitly approved local operating-area policy. Do not use the end-to-end customer corridor as a substitute for the actual local leg endpoints. The customer corridor and operational leg tariffs answer different questions.

### 2.4 Quote and booking snapshots

- Customer shipment quotes snapshot route mode, service-zone endpoints, leg sequence, leg types, hub IDs and coordinates.
- Partner shipment quotes snapshot route topology and partner rate-card/rate details.
- Integration quote options persist a route snapshot and package-rate snapshot; quote-session idempotency replays a stored response.
- Accepted `ShipmentQuote` records retain `inputSnapshot`, `chargeBreakdown`, quote version, partner references and acceptance metadata.

**Required change:** extend new quote snapshots with a stable canonical route-resolution object. At minimum preserve:
- requested origin/destination State and LGA IDs;
- resolved origin/destination endpoint IDs and scope;
- resolved `GeographicCorridor.id` and service type;
- match mode: `EXACT_LGA` or `AUTHORIZED_STATE_FALLBACK`;
- State fallback corridor ID and policy/authorization version when used;
- route mode and resolved operational legs;
- each selected pricing authority, tariff/rate ID, version, currency, effective interval and minor-unit amounts;
- quote assessment timestamp and quote expiry.

Historical snapshots remain readable as-is. Do not rewrite accepted quotes or booking pricing snapshots.

### 2.5 Execution readiness

- The execution-readiness service assesses local driver, partner and hub execution using the resolved delivery-leg topology, accepted quote snapshot, package facts, location freshness, driver capability, coverage and hub/partner state.
- Readiness is not a price calculation. The existence of a tariff cannot establish driver capacity, a valid vehicle, hub capacity or a contracted partner executor.
- In the audited baseline, local driver candidate repository paths still include legacy service-zone coverage predicates in addition to exact LGA checks. PR #451 is a separate open change intended to remove that legacy driver-zone geography dependency. This audit branch predates its merge and must be rebased onto the integrated result before any readiness implementation.

**Required change:** readiness must evaluate canonical corridor availability and the route's execution plan independently, then assess each leg's executor. Do not reintroduce service-zone coverage as a proxy for driver LGA coverage. Keep the distinct admin/readiness dimensions visible.

## 3. Resolution policy that must be implemented

### 3.1 Exact LGA match first

For an LGA-addressed customer route:
1. Resolve canonical pickup and destination State/LGA identities from trusted booking endpoint fields.
2. Require both requested endpoint LGAs to be service-enabled for the requested service.
3. Look for the exact directed LGA → LGA corridor for the requested service.
4. Require that corridor to be enabled and effective at the quote assessment timestamp.
5. If exact corridor is absent, only consider State → State fallback when the exact parent-State corridor exists, is enabled/effective, and explicitly authorizes LGA fallback.
6. If neither path is valid, fail closed with a precise geographic-availability status.

No reverse-direction lookup, nearest-corridor lookup, all-to-all inference, coordinate-only identity, or silent legacy zone fallback is permitted.

### 3.2 State-level requests

A State → State corridor is a coarse route policy. It must not be expanded into thousands of persisted LGA pairs. At quote time it may authorize the requested LGA pair only if the explicit fallback flag and all service-availability checks pass. The quote must snapshot the exact State corridor and both requested LGAs.

### 3.3 Effective-time and concurrency rules

- Use a single transaction timestamp for endpoint service availability, corridor availability, pricing effective windows and quote expiry calculations.
- Use half-open intervals: `startsAt <= assessedAt < endsAt`; null bounds are unbounded.
- Recheck corridor and selected tariff/rate versions during quote acceptance, booking creation and any quote-selection transition that currently revalidates price.
- A changed corridor policy, fallback authorization, route mode, hub sequence or pricing version makes an outstanding quote stale; require a new quote. Do not silently reprice an accepted quote.
- Preserve serializable transaction/retry and idempotency behavior already present in the quote lifecycles.

## 4. Readiness contract

Expose independent readiness dimensions rather than one overloaded boolean:

| Dimension | Required evidence |
|---|---|
| Geographic endpoint readiness | Canonical endpoint exists; State/LGA relationship valid; service enabled at both requested LGAs. |
| Corridor readiness | Exact corridor or explicitly authorized State fallback is enabled and effective. |
| Commercial readiness | The route mode's own pricing authority resolves exactly one valid tariff/rate for every required package/leg; currency and effective windows match. |
| Route-plan readiness | Route mode, leg order, hub sequence, service zones and endpoint identities form a valid persisted plan. |
| Driver readiness | Service preference, exact required LGA coverage for each local leg, KYC/vehicle capability, current location and assignment capacity. |
| Hub readiness | Selected hubs are active, accept the packages, have required capacity and each required hub-pair/handling tariff exists. |
| Partner readiness | Active verified partner/agreement, matching partner rate card and executor/contract capacity for the assigned route. |
| Quote readiness | All required dimensions pass for the selected route option and quote snapshot is current. |

A quote may be **commercially priced but execution-unready** only where the existing product contract explicitly allows an operational-review quote. It must not be presented as dispatch-ready or automatically booked/assigned. Missing customer price coverage remains a no-quote condition.

## 5. Service-specific scope

| Service | Corridor use | Pricing authority | Required caution |
|---|---|---|---|
| Parcel Delivery — LOCAL_DIRECT | Required directed customer corridor | PlatformRouteRate | Preserve per-package matching, customer/platform/driver amount separation. |
| Parcel Delivery — HUB_ASSISTED | Required directed customer corridor plus operational leg geography | PlatformOperationalTariff scopes | Hub pair and handling remain hub-addressed; local legs need locality-aware locators. |
| Parcel Delivery — END_TO_END | Required directed customer corridor plus partner execution route | PartnerRate / PartnerRateCard plus separate PricingRule | Partner cost, platform fee and customer total remain separate. |
| Passenger Ride | Directed ride corridor | Ride fare engine / future ride-specific corridor override | No parcel weight/dimension tariff reuse. |
| Hub Point / Business Logistics | Only after their route and pricing semantics are defined | Service-specific authority | Do not enable corridor administration as if it created commercial coverage. |

## 6. Implementation sequence

1. **2A — Pricing authority contract:** decide canonical corridor association for PlatformRouteRate, PartnerRate and platform route availability; decide how local operational tariffs resolve LGA endpoints; keep HUB_PAIR/HUB_HANDLING and payout authorities separate.
2. **2B — Shared corridor resolver:** implement exact LGA lookup and explicit State fallback as a single transaction-scoped service. Return a typed resolution snapshot; never embed fallback logic independently in each pricing engine.
3. **2C — Platform direct parcel adapter:** adapt platform availability/tariff assessment to canonical corridor; retain package bands and money semantics.
4. **2D — Partner rate adapter:** adapt partner-rate lookup while preserving rate-card/agreement authority and separate PricingRule connection fee.
5. **2E — Hub-assisted local-leg adapter:** local pickup/final-mile locality-aware tariff identity; preserve hub-pair and hub-handling scopes.
6. **2F — Quote snapshot/revalidation:** integrate customer, partner and integration quote flows; ensure idempotent replay returns the same resolution and price snapshot.
7. **2G — Readiness aggregation:** separate geographic, corridor, commercial and execution readiness; align driver geography with PR #451 before touching local driver readiness.
8. **2H — Ride and other services:** separate audit and contract before enabling service-specific corridor pricing.
9. **2I — Admin/frontend:** manage corridor availability, tariff association and readiness evidence without bundling unrelated activation controls.

## 7. Migration and rollout safeguards

- Do not backfill old zone-pair availability into every LGA pair. That would silently invent commercial authorization.
- Do not clone legacy PlatformRouteRate or PartnerRate rows across all LGAs in a zone.
- Do not infer State fallback permission from a legacy State-wide service zone.
- Do not mutate existing rate cards, active tariffs, accepted quotes, booking snapshots, partner contracts, payouts, payables or settlement records.
- Prefer additive nullable corridor references or new corridor-scoped tables, with database constraints and explicit versioning. Decide uniqueness and overlap constraints before writing migrations.
- Keep legacy zone-based pricing available only for historical quote revalidation and an explicit, time-bounded compatibility policy. New canonical-LGA quotes must not fall back to legacy lookups.
- No production migration, SQL, seed, tariff publication or corridor enablement until the relevant PR is reviewed, merged and the production schema preflight is read-only and scoped.
- No corridor should be declared booking-ready solely because a corridor and tariff exist.

## 8. Design decisions resolved by Phase 2A

The decisions below are now resolved in [the Phase 2A pricing contract](canonical-corridor-pricing-phase-2a-contract.md). The contract is the implementation authority; this audit remains the discovery record.

1. **Platform rate representation:** add `geographicCorridorId` to PlatformRouteRate and route availability, or create corridor-scoped tariff tables? Prefer additive FK only if rate identity/version/overlap constraints can be made unambiguous without breaking legacy rows.
2. **Partner rate representation:** add corridor identity to PartnerRate or introduce a corridor-scoped partner rate model? Partner agreement/rate-card version remains the governing commercial authority either way.
3. **Local operational tariffs:** should LOCAL_ZONE be keyed by canonical LGA plus leg type (with service zone retained only as execution context), or by a separate operational locality/coverage identity? A State service region must not collapse multiple local pickup/final-mile price points.
4. **State fallback precedence:** exact LGA corridor always wins; if absent, can the State fallback be considered only when no exact corridor exists, or can an exact disabled corridor intentionally block fallback? Recommended: an explicit exact disabled corridor blocks fallback, so an administrator's negative decision cannot be bypassed by a broader policy.
5. **Partner route vs geographic corridor:** define how END_TO_END route resolution chooses partner availability/executor and ensure the canonical corridor is a geographic gate, not a partner assignment.
6. **Ride fare:** determine whether corridor is an availability gate only or whether a ride-specific corridor override is supported. Keep the ride fare engine separate.
7. **Readiness response contract:** define stable blocker codes and per-dimension statuses consumed by the frontend; do not expose only a single `ready` flag.

## 9. Audit conclusion

The correct next implementation is not a universal corridor tariff table. It is a shared canonical corridor resolver plus thin adapters into the existing pricing authorities. The adapters must preserve the distinct commercial models:

- platform customer tariff and driver payout;
- contracted partner rate and platform connection fee;
- hub-assisted local-leg, hub-pair and handling tariffs;
- ride fare rules;
- internal driver payout policy.

**Phase 2A has now defined the pricing authority contract and minimal additive schema. The next implementation is Phase 2B: a shared canonical corridor resolver.**
