# Phase 1 — Canonical Directed Corridors

**Status:** Phase 1A persistence and Phase 1B administration/read model implemented and validated in PR #454; Phase 2 pricing/readiness integration is audited separately in [the Phase 2 audit](canonical-corridor-pricing-readiness-phase-2-audit.md) and [the Phase 2A pricing contract](canonical-corridor-pricing-phase-2a-contract.md).  
**Base:** `main` at the branch point used for this phase.  
**Scope:** Canonical directed route identity and the contract that later pricing and route-availability integrations must consume.

## 1. Problem

The current platform route-rate and route-availability records use `originServiceZoneId` and `destinationServiceZoneId`. A State-wide service region containing multiple selected LGAs gives every LGA in that region the same service-zone identity. Therefore an intra-State route such as Ife Central → Osogbo cannot be represented as a distinct directed corridor.

The same legacy endpoint dependency appears in partner rates, operational local-leg tariffs, route planning and readiness. This phase must not solve that by treating a State service region as a pricing zone.

## 2. Domain boundaries

Keep these records and decisions independent:

- **Service-region membership:** which canonical LGAs belong to an activated State service region.
- **LGA service availability:** whether a particular service is offered in a particular LGA.
- **Directed corridor availability:** whether service may be offered from endpoint A to endpoint B.
- **Customer pricing:** what the selected route mode and service/package costs.
- **Execution readiness:** whether a driver, vehicle, hub or partner can execute the resolved plan.
- **Quote readiness:** whether all route, price, package and execution requirements for this request are satisfied.

A State or LGA being service-enabled does not automatically enable any outgoing or incoming corridor. A corridor being enabled does not imply a tariff exists. A tariff does not imply execution capacity.

## 3. Canonical endpoint contract

A corridor endpoint has exactly one of these shapes:

| Scope | Required identity | Forbidden identity |
|---|---|---|
| `STATE` | canonical `stateId` | `lgaId` |
| `LGA` | canonical `stateId` and canonical `lgaId` belonging to that State | an LGA belonging to another State |

A directed corridor is an ordered pair of endpoints plus service type. Supported pairs:

- LGA → LGA, within one State;
- LGA → LGA, across States;
- State → State, across States;
- State → State, across States only. A same-State State → State corridor is invalid because both endpoints would resolve to the same canonical endpoint; intra-State corridors must identify distinct LGAs.

Do not support mixed LGA → State or State → LGA endpoints in this phase. Do not infer endpoints from service-zone IDs, free-text addresses, approximate coordinates, driver coverage or route geometry.

Database enforcement must include:
- valid endpoint shape checks;
- composite LGA/State referential integrity;
- unique directed corridor identity per service type, including State endpoints where nullable LGA columns would otherwise defeat ordinary unique constraints;
- no automatic reverse-direction record;
- no implicit symmetry.

The selected representation is a normalized endpoint registry plus directed corridor table. Endpoint identity uses a unique canonical key (`STATE:<stateId>` or `LGA:<lgaId>`), while a composite LGA/State foreign key preserves parent identity. PostgreSQL triggers enforce same-scope corridor endpoints, State-only LGA fallback authorization and immutable endpoint identity. Do not weaken referential integrity merely to make Prisma schema syntax convenient.

## 4. Direction, availability and fallback

A → B and B → A are independent corridor identities and independent availability decisions.

Route availability is a separate lifecycle from tariff lifecycle. It must support effective windows and actor-attributed audit events. Publishing a tariff must not enable a corridor; enabling a corridor must not create or imply a tariff.

Default price resolution is **exact LGA corridor only** for LGA requests. State → State fallback is permitted only when an administrator explicitly enables fallback on the applicable State corridor and the requested service and route mode are compatible. No reverse-direction, nearest-corridor or silent fallback is allowed.

When State fallback is used, the quote must preserve:
- requested origin and destination State/LGA identities;
- resolved corridor identity and endpoint scope;
- exact-vs-State-fallback match classification;
- fallback authorization/policy version;
- price source, tariff/rate ID and version, currency and effective window.

The fallback policy must be auditable and deterministic. If no exact corridor or explicitly permitted State fallback exists, the quote fails closed.

## 5. Pricing authorities remain distinct

A canonical corridor is geographic/route identity; it is not a universal tariff row.

- **Local-direct parcel:** platform customer transport charge, platform charge and internal driver payout remain separate amounts; package category and canonical weight/dimension bands remain applicable.
- **Hub-assisted parcel:** retain local pickup/final-mile operational tariffs, directed hub-pair transport tariffs and hub-handling tariffs. The route corridor identifies the customer movement; the resolved leg plan selects the applicable operational tariffs.
- **End-to-end partner parcel:** retain partner agreement/rate-card authority and partner transport cost; assess platform fee separately.
- **Passenger Ride:** retain ride fare semantics (base/minimum, distance/time and any explicit corridor override). Parcel weight bands do not apply.
- **Business Logistics and future services:** define their own pricing basis and quote requirements before enabling corridor pricing for them.
- **Driver payout:** remains internal compensation and must not be conflated with customer price or partner cost.

The initial schema should not rewrite historical quote snapshots, booking snapshots, partner contracts, existing tariff rows or settlement records.

## 6. Route topology is not pricing topology

The current route planner resolves parcel execution as `LOCAL_DIRECT`, `HUB_ASSISTED` or `END_TO_END`. Preserve this distinction. A cross-State LGA corridor may resolve to hub-assisted or partner execution; creating a canonical corridor must not force it into the local-direct `PlatformRouteRate` engine.

Route resolution must happen before selecting the commercial authority. Quote acceptance must revalidate the pinned route topology and the exact tariff/rate versions. A change in hubs, partners or route mode must require a new quote rather than silently repricing an accepted snapshot.

## 7. Compatibility and migration strategy

- Add new canonical corridor identity without deleting or rewriting legacy ServiceZone-based records.
- Do not backfill corridor rows from legacy zone pairs. A State-zone pair does not prove which LGA endpoints were commercially approved.
- Do not automatically translate legacy route availability into all-to-all LGA corridor availability.
- Keep legacy read/quote paths available during a controlled compatibility window, but new LGA-aware routes must not fall back to legacy zone identity.
- Any dual-read or dual-write period must be explicit, observable and time-bounded. No ambiguous "try new then old" resolution.
- Preserve historical pricing/quote snapshots and existing idempotency, payment, payout and settlement invariants.

## 8. Implementation sequence

1. **1A — Data contract and constraints:** settle endpoint representation, uniqueness and composite FK strategy; add schema and migration on a dedicated branch; validate migration on an isolated task database.
2. **1B — Corridor administration:** create/list/update directed corridor availability with validators, service-owned transactions, audit actor/reason and effective windows.
3. **1C — Read model:** expose exact endpoint identities, direction, availability and fallback policy without mixing in tariffs or execution capacity.
4. **1D — Pricing adapters:** adapt local-direct platform rates, partner rates and hub-assisted leg assessment to canonical endpoints in separate scoped changes.
5. **1E — Quote snapshots:** persist exact/fallback resolution and all source versions; revalidate on acceptance.
6. **1F — Admin UI and readiness:** add LGA/State endpoint selectors and independent geographic, route, commercial and execution readiness.

Phase 1A does not alter production data. Its migration has been applied and behavior-tested only on a disposable Prisma task database. No production SQL, seed, migration or deployment is authorized by this design document.

## 9. Required regression matrix

- Same-State LGA → LGA works with one State service region.
- Cross-State LGA → LGA works with distinct canonical endpoints.
- State → State is configurable and never silently applies to LGA endpoints.
- Exact LGA tariff wins over permitted State fallback.
- State fallback fails when its explicit policy is disabled or expired.
- A → B and B → A are independent for availability and pricing.
- LGA/State mismatch is rejected by both application validation and database constraints.
- Missing endpoint identity fails closed.
- Route availability does not create a tariff; tariff publication does not enable availability.
- Route mode selects the correct pricing authority: local-direct, hub-assisted or partner.
- Historical quotes and bookings retain their original snapshots.
- No changes to payment, idempotency, driver payout, partner settlement or recovery invariants.

## 10. Explicit exclusions

This phase does not:
- remove ServiceZone from service-region membership or historical booking/leg records;
- redesign driver LGA coverage or dispatch eligibility;
- change Passenger Ride activation/readiness (the separate Phase 0 contract);
- define new ride pricing formulas;
- create production tariffs, route availability, hubs, partner agreements or driver coverage;
- infer routes from maps, distance, coordinates or administrative adjacency.


## 11. Phase 1A implementation snapshot

**Branch:** `feature/canonical-directed-corridors`

**Migration:** `20261221120000_canonical_directed_corridors`

Phase 1A introduces:

- `GeographicEndpoint`: one canonical State or LGA endpoint, keyed as `STATE:<stateId>` or `LGA:<lgaId>`.
- `GeographicCorridor`: one ordered endpoint pair and service type, with independent enablement, effective window and explicit `allowsLgaFallback`.
- Composite LGA/State foreign key, endpoint-shape check, unique canonical endpoint key and directed corridor uniqueness.
- Database trigger rejecting mixed State/LGA corridor pairs and rejecting LGA fallback on anything other than State-to-State corridors.
- No legacy data backfill and no change to existing ServiceZone-based rates, partner rates, operational tariffs, quote snapshots or booking records.

The canonical endpoint table is a registry populated on demand by the future corridor administration service; this migration does not create endpoint records for all 37 States or 774 LGAs. The corridor table is empty after migration.

**Validation evidence:** backend regression suite passed; application topology passed; Prisma schema and PostgreSQL constraints workflow passed. The migration was applied to an isolated Prisma task database. A disposable SQL behavior test verified reverse-direction independence, State fallback acceptance, mixed-scope rejection, composite LGA/State rejection and immutable endpoint identity. Both canonical tables were empty after the test. No production database application is authorized by this phase branch.


## 12. Phase 1B — corridor administration

The admin API now provides:

- `GET /api/v1/admin/geographic-corridors/corridors` with service, direction, endpoint scope, state and enablement filters.
- `POST /api/v1/admin/geographic-corridors/corridors` to resolve or create canonical endpoint registry rows and create a directed corridor disabled by default.
- `PATCH /api/v1/admin/geographic-corridors/corridors/:corridorId/availability` to update enablement, effective windows and State fallback authorization without changing endpoint identity or service type.

All mutations require an authenticated ADMIN or PLATFORM_OWNER, a non-empty operational reason, serializable transaction handling and actor-attributed before/after audit events. Endpoint resolution verifies the supplied State and, for LGA scope, verifies that the LGA belongs to that exact State. The API deliberately does not require LGA service availability, route tariff or driver/hub/partner capacity to create or enable corridor identity; those remain separate readiness dimensions.

The endpoints are documented in `docs/openapi.yaml`. Automated tests cover State/LGA scope validation, reverse-direction identity, explicit State fallback, effective windows, strict boolean query parsing, endpoint upsert and audit behavior.

**Not yet implemented:** pricing adapters, quote-resolution snapshots, readiness aggregation and Admin frontend.
