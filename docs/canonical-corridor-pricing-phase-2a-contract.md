# Canonical corridor pricing contract — Phase 2A

**Status:** design decision record; no pricing implementation or database migration in this phase.  
**Depends on:** PR #454 (canonical geographic endpoints and directed corridors).  
**Related audit:** [Phase 2 pricing and readiness audit](canonical-corridor-pricing-readiness-phase-2-audit.md).

## 1. Decision summary

Adopt one shared, transaction-scoped canonical corridor resolver and add explicit corridor/locality locators to the existing service-specific pricing authorities. Do not introduce a universal price table and do not clone legacy zone rates into LGAs.

The model remains split by commercial responsibility:

1. Platform direct parcel transport: `PlatformRouteRate`.
2. Platform direct parcel route authorization: `PlatformRouteAvailability`.
3. Contracted partner transport: `PartnerRate`, governed by `PartnerRateCard` and `PartnerAgreement`.
4. Hub-assisted customer charges: `PlatformOperationalTariff`, with separate local-LGA, hub-pair and hub-handling scopes.
5. Local driver compensation: `PlatformDriverPayoutRule`, independent from customer charges.
6. Partner connection fee: `PricingRule`, independent from partner transport rate.
7. Passenger rides: existing ride fare/pricing snapshot path; separate design and implementation.

A canonical corridor is a geographic/service route authorization. It does not by itself prove a price exists, a partner has capacity, a driver is eligible, a hub is operational, or a quote can be accepted.

## 2. Canonical resolver contract

Implement a shared resolver with an interface equivalent to:

```js
resolveGeographicCorridor({
  tx,
  serviceType,
  originStateId,
  originLgaId,
  destinationStateId,
  destinationLgaId,
  now,
})
```

The resolver must receive canonical IDs from persisted booking endpoints, not infer them from free-text addresses or coordinates. Coordinates may be used by the existing service-zone/dispatch resolver, but they are not canonical geographic identity.

### 2.1 Preconditions

- Origin and destination State IDs must exist.
- Each LGA must exist and belong to the supplied State using the canonical composite State/LGA relationship.
- Both endpoint LGAs must be explicitly service-enabled for the requested service through the relevant `ServiceZoneLga` membership and effective `LgaServiceAvailability` records, with the parent service zone, State and country active.
- Both service-zone IDs on the booking must be consistent with the persisted LGA membership used for the serviceability check. Do not accept a state-wide zone as proof that every LGA is enabled.
- Use one transaction timestamp for all checks.

### 2.2 Resolution precedence

1. Resolve the exact directed LGA → LGA corridor for `serviceType`.
2. If an exact corridor record exists, it is authoritative:
   - enabled and effective: return `EXACT_LGA`;
   - disabled, not-yet-effective or expired: return a geographic blocker. **Do not bypass an explicit exact-corridor denial using State fallback.**
3. Only when no exact LGA corridor record exists, resolve the directed parent State → State corridor.
4. State fallback is valid only if the State corridor is enabled/effective and `allowsLgaFallback=true`.
5. Otherwise return `CORRIDOR_UNAVAILABLE` or a more precise blocker.

A State → State corridor whose origin and destination are the same State is invalid. Intra-State routes require distinct LGA → LGA endpoints. Reverse direction is a separate corridor and must never be inferred.

### 2.3 Resolver result

Return a typed result that includes:
- `status`: `RESOLVED` or a stable blocker code;
- `matchMode`: `EXACT_LGA` or `AUTHORIZED_STATE_FALLBACK`;
- requested origin/destination State and LGA IDs;
- resolved origin/destination `GeographicEndpoint.id` values;
- selected `GeographicCorridor.id`, service type, enabled/effective values and `policyVersion`;
- for State fallback, the exact State endpoint IDs and explicit fallback authorization;
- `resolvedAt` and resolver contract version.

Do not return a successful result with missing endpoint identity. Do not perform reverse, nearest, all-to-all, coordinate-only or legacy-zone fallback.

## 3. Pricing authority schema decisions

### 3.1 Platform direct parcel

**Decision:** extend the existing `PlatformRouteRate` and `PlatformRouteAvailability`; do not create parallel platform tariff tables.

Add nullable `geographicCorridorId` to each model and make the legacy `originServiceZoneId` / `destinationServiceZoneId` fields nullable. Add the corresponding optional Prisma relation to `GeographicCorridor`.

Database CHECK constraint on each row must enforce exactly one locator shape:
- legacy: both service-zone IDs are non-null and `geographicCorridorId` is null; or
- canonical: `geographicCorridorId` is non-null and both service-zone IDs are null.

Reject half-populated zone pairs and rows containing both locator forms. Add a DB-enforced service-type match between the row and referenced corridor (use a composite unique key/FK or a trigger if the schema cannot express it as a normal FK). Keep the existing zone-pair uniqueness/indexes for legacy rows and add corridor lookup indexes/uniqueness for canonical availability.

Responsibilities:
- `GeographicCorridor` controls geographic availability for the service.
- `PlatformRouteAvailability` controls whether the platform-direct commercial channel is available on that corridor.
- `PlatformRouteRate` supplies package-band price and the existing customer transport/platform/driver payout amounts.
- All three checks are required for a new platform-direct quote.

Keep package category, weight/dimension matching, currency, effective windows, overlap rejection and monetary fields unchanged. Do not copy legacy rows to a corridor. Canonical quote assessment queries only the corridor locator; legacy quote revalidation queries only the legacy locator.

### 3.2 Contracted partner parcel

**Decision:** extend `PartnerRate` with nullable `geographicCorridorId`, make its legacy service-zone pair nullable, and enforce the same exactly-one-locator database constraint and service-type match. Keep `rateCardId` mandatory.

This preserves:
- partner agreement ownership;
- rate-card versioning and currency;
- partner transport amount and package bands;
- partner quote and payable linkage;
- the separate platform connection fee resolved through `PricingRule`.

A canonical partner quote must use the corridor-scoped PartnerRate only. Do not make a platform tariff the fallback for a missing partner rate. No automatic partner rate conversion or cloning.

### 3.3 Hub-assisted local tariffs

**Decision:** add a distinct `LOCAL_LGA` value to `PlatformOperationalTariffScope` rather than overloading `LOCAL_ZONE`.

Add nullable `geographicEndpointId` to `PlatformOperationalTariff` and `PlatformOperationalTariffAvailability`, with optional relation to `GeographicEndpoint`.

Database constraints:
- `LOCAL_LGA`: exactly one LGA-scoped endpoint locator; `serviceZoneId`, hub IDs and handling hub ID are null; `legType` is `LOCAL_PICKUP` or `FINAL_MILE`.
- `LOCAL_ZONE`: preserve existing service-zone locator shape for legacy quote compatibility.
- `HUB_PAIR`: preserve distinct origin and destination HubPoint IDs.
- `HUB_HANDLING`: preserve one HubPoint ID and operation type.
- Reject mixed or incomplete locator shapes; validate the referenced endpoint has scope `LGA`.

Lookup uses the origin LGA for `LOCAL_PICKUP` and destination LGA for `FINAL_MILE`. Do not use the whole customer corridor as the local-leg tariff locator. Do not change hub-pair or hub-handling identity.

### 3.4 Local driver payout

**Decision:** keep `PlatformDriverPayoutRule` separate from customer tariffs, but add an LGA-scoped locator for new local execution.

Add nullable `geographicEndpointId`; make legacy `serviceZoneId` nullable; enforce exactly one of the two locator shapes. Canonical rows must reference an LGA endpoint and be limited to `LOCAL_PICKUP` or `FINAL_MILE`. Preserve current version, package band, currency and payout amount semantics.

The local pickup payout resolves against pickup LGA; final-mile payout resolves against destination LGA. Never derive driver compensation as a residual or percentage of customer transport price. Existing zone rules remain legacy-only and are not cloned into LGAs.

### 3.5 Partner connection fee and other PricingRule fields

**Decision:** no Phase 2A schema change to `PricingRule`.

The existing partner connection fee is a platform charge, not partner transport cost. Keep its existing origin-service-zone-specific then global resolution for the explicitly supported legacy flow. For new canonical partner quotes, the quote must snapshot the selected PricingRule ID, version, currency, amount and effective window. Do not silently select a destination zone, corridor, or arbitrary LGA rule.

If corridor-specific connection-fee policy becomes necessary, design it as a separately scoped fee-policy change; do not overload partner rate or platform route tariff.

### 3.6 Passenger rides

No parcel corridor rate or package-band table may be used for rides. Phase 2A only defines that ride quote/booking snapshots should eventually carry the same geographic resolution evidence. Whether a corridor is an availability gate only or a ride-specific fare override requires a separate ride pricing contract.

## 4. Corridor policy versioning

Add `policyVersion Int @default(1)` to `GeographicCorridor`.

Every admin mutation that changes `isEnabled`, `startsAt`, `endsAt` or `allowsLgaFallback` increments this version atomically in the same transaction as the operational audit event. Endpoint identity and service type remain immutable.

The version is not a replacement for tariff versions. It is a concurrency/revalidation token for corridor policy. A quote snapshot records the selected corridor ID and policy version. Before acceptance, compare the current corridor policy version and effective state with the snapshot. If changed, return a stale-quote conflict and require a fresh quote; never silently reprice.

## 5. Quote snapshot contract

No new scalar columns are required on `ShipmentQuote` or `IntegrationQuoteOption` for Phase 2A. Their existing JSON snapshot fields can carry a versioned, immutable object. Add `geographicResolution` to the existing route snapshot/input snapshot with this logical shape:

```json
{
  "contractVersion": 1,
  "resolverVersion": 1,
  "serviceType": "PARCEL_DELIVERY",
  "matchMode": "EXACT_LGA",
  "origin": {
    "stateId": "canonical-state-id",
    "lgaId": "canonical-lga-id",
    "endpointId": "geographic-endpoint-id"
  },
  "destination": {
    "stateId": "canonical-state-id",
    "lgaId": "canonical-lga-id",
    "endpointId": "geographic-endpoint-id"
  },
  "corridor": {
    "id": "geographic-corridor-id",
    "policyVersion": 1,
    "allowsLgaFallback": false,
    "startsAt": null,
    "endsAt": null
  },
  "resolvedAt": "ISO-8601 timestamp"
}
```

For State fallback, `matchMode` is `AUTHORIZED_STATE_FALLBACK`; `corridor` identifies the State → State record and its policy version; origin/destination still retain the actual requested State and LGA IDs. Never replace the requested LGAs with the broader State endpoints in the snapshot.

The same quote snapshot must retain the selected commercial authority:
- platform direct: PlatformRouteRate ID/version and all money/package/effective fields;
- partner: PartnerRate ID, PartnerRateCard ID/version, PartnerAgreement ID plus the applicable PartnerAgreementRevision ID/version, transport amount and separate PricingRule ID/version/connection fee;
- hub-assisted: each local-LGA tariff, each hub-pair tariff and each hub-handling tariff ID/version, with per-leg/package breakdown;
- local driver payout: payout-rule ID/version and amount where payout is part of the quote assessment.

Existing `ShipmentQuote.inputSnapshot`, `chargeBreakdown`, `IntegrationQuoteOption.routeSnapshot`, `packageRateSnapshot` and operational assessment JSON are sufficient storage locations. Do not rewrite old JSON snapshots or add new required scalar columns without a separate need.

## 6. Quote lifecycle invariants

- Resolve corridor, service availability, commercial tariff and route plan inside the same serializable transaction and with the same `now`.
- Effective windows are half-open: `startsAt <= now < endsAt`; null endpoints are unbounded.
- Preserve existing idempotency keys, payload hashes, quote version allocation, expiry, supersession and transaction retry behavior.
- Idempotent replay returns the previously persisted snapshot and price; it must not re-resolve a corridor or recalculate a quote.
- Before quote acceptance, revalidate expiry, corridor policy version/effective state, endpoint service availability, selected pricing authority/version/effective state and the route-plan identity.
- If any required policy or price input changed before acceptance, reject the outstanding quote as stale and require a new quote.
- After acceptance, accepted quote money and snapshots are immutable. Later corridor or tariff changes affect future quotes, not historical accepted bookings, payouts, payables, ledger entries or settlements.
- Execution readiness consumes the accepted snapshot; it does not silently substitute a different corridor, rate, hub route or partner.

## 7. Readiness contract

Return independent dimensions with stable status and blocker codes:

| Dimension | Pass condition |
|---|---|
| `ENDPOINT_SERVICE` | Both actual endpoint LGAs have effective service availability through valid service-zone membership. |
| `GEOGRAPHIC_CORRIDOR` | Exact directed LGA corridor or authorized State fallback is enabled/effective and policy version matches. |
| `COMMERCIAL_PRICING` | Exactly one valid tariff/rate covers every required package and route leg for the selected route mode. |
| `ROUTE_PLAN` | Route topology and ordered local/hub/partner legs match the quote snapshot. |
| `DRIVER_EXECUTION` | Service preference, exact required LGA coverage, driver/vehicle/KYC/location and assignment capacity pass for each local leg. |
| `HUB_EXECUTION` | Selected hubs are active, accept packages, have capacity, and required hub-pair/handling tariffs exist. |
| `PARTNER_EXECUTION` | Partner/agreement is active and verified, rate card is valid, and required partner execution capacity/assignment exists. |
| `QUOTE_VALIDITY` | Quote is unexpired and its pre-acceptance policy/pricing snapshot is current. |

Do not collapse these into one boolean without preserving all blocker details. A priced route may be pending execution review only where the existing quote contract allows that state; it must not be labelled dispatch-ready.

**Dependency:** align local driver readiness with PR #451, which removes legacy driver-to-service-zone coverage predicates. Do not reintroduce `DriverCoverage` as proof of local execution coverage. Keep active service-zone/LGA membership as a separate service-activation check.

## 8. Migration and rollout plan

1. Add nullable columns, optional relations and new enum scope only; no data backfill.
2. Preserve every existing zone-based row and its required legacy locator shape.
3. Add CHECK constraints and supporting indexes before enabling application writes to canonical locators.
4. Update admin validators/services to create/publish canonical-scoped rates and require an audit reason.
5. Update shared resolver and each adapter behind explicit canonical path selection.
6. Add tests for legacy and canonical locator isolation, fallback precedence, time windows, ambiguity, quote replay, stale acceptance and historical snapshot preservation.
7. Run migrations and PostgreSQL constraint tests on disposable databases; perform production read-only schema preflight before any production migration.
8. Roll out new corridor-scoped pricing only after explicit admin configuration. No automatic rate publication or activation.

No production SQL, migration, tariff creation, backfill, booking update or financial record mutation is authorized by this design document.

## 9. Required test matrix before implementation can be accepted

- Exact LGA corridor enabled beats an available State fallback.
- Exact LGA corridor disabled/expired blocks fallback.
- No exact record plus enabled State corridor with fallback permission resolves State fallback.
- State corridor without fallback permission fails.
- Reverse corridor does not resolve forward route.
- Intra-State State → State corridor is rejected; distinct LGA → LGA works.
- Either endpoint LGA service disabled blocks a route even when corridor is enabled.
- State/LGA mismatch and unknown canonical IDs fail closed.
- Platform direct tariff cannot read PartnerRate or operational tariffs.
- Partner quote cannot fall back to platform tariff; partner rate and PricingRule remain separately snapshotted.
- LOCAL_PICKUP uses origin LGA; FINAL_MILE uses destination LGA.
- HUB_PAIR and HUB_HANDLING remain hub-keyed.
- Payout rule never reads customer tariff amounts.
- Legacy rows resolve only in explicitly supported legacy/historical paths.
- Ambiguous package bands remain blocked.
- Effective-window boundaries are tested at exact start and exact end.
- Concurrent corridor mutation invalidates a pending quote at acceptance.
- Idempotent replay returns the exact stored route and pricing snapshot.
- Accepted historical quotes and downstream financial records remain unchanged after future tariff/corridor changes.

## 10. Phase 2A exit criteria

Phase 2A is complete when the schema locator shapes, service ownership, fallback precedence, policy versioning, quote snapshot contract, and readiness dimensions are accepted and captured in this document.

The next implementation phase should be **2B — shared canonical corridor resolver**, followed by a focused migration and adapters. Do not combine 2B with the tariff schema migration or quote lifecycle changes.
