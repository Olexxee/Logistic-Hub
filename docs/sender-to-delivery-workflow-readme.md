# Sender-to-Delivery Workflow

**Status:** Workflow decomposition and domain boundaries documented; sender-facing State/LGA selection is a confirmed gap.  
**Backend:** [Olexxee/Logistic-Hub](https://github.com/Olexxee/Logistic-Hub)  
**Frontend:** [Olexxee/logistic-frontend](https://github.com/Olexxee/logistic-frontend)  
**Purpose:** Define the complete operating flow from Admin configuration to sender booking, delivery execution and financial close-out. This document separates implemented behavior from planned work; a screen, route or seeded record is not proof that an operational capability is live.

---

## 1. Operating model

Logistic Hub owns the logistics lifecycle. The sender supplies shipment intent and accurate location/package facts. Admin configures where and how the platform may operate. The backend independently resolves serviceability, route options, commercial terms and execution state.

The system must never collapse these separate questions into one:

1. **Where is the address?** Country, State, LGA, street address and coordinates.
2. **Can Logistic Hub serve that point?** Active service-zone boundary and effective parcel availability.
3. **Can these endpoints be connected?** An approved directed route/corridor and a feasible execution plan.
4. **Can the shipment be priced?** Complete, effective tariffs or partner rate-card terms for every required leg/package.
5. **Can the shipment actually be executed now?** Eligible drivers/vehicles, partner capacity, hubs, dispatch and custody readiness.
6. **Has the commercial/financial event happened?** Sender acceptance, payment verification, payable creation, refund review and settlement are distinct states.

A positive answer to one question does not imply a positive answer to the next.

## 2. Geography hierarchy and the Local Government boundary

The Nigerian reference hierarchy is:

```
Country (Nigeria)
  └── State-level unit (36 States + FCT)
       └── Local Government Area (774 LGAs / FCT Area Councils)
            └── Service Zone (operational polygon; optionally associated with an LGA)
                 └── Service Availability (e.g. PARCEL_DELIVERY)
```

### What each level means

| Level | Purpose | Authority |
|---|---|---|
| Country | National reference and country-level policy | Admin-managed reference data |
| State / FCT | Administrative grouping and route classification | Admin-managed reference data |
| LGA / FCT Area Council | Human-readable administrative locality; helps sender describe an address and supports operational reporting | Admin-managed reference data |
| Service Zone | Actual geographic area resolved by coordinates for an operational service | Admin defines and maintains its boundary |
| Service Availability | Whether a service is enabled for a zone during an effective time window | Admin |
| Directed Route Availability | Explicit approval for an origin-zone → destination-zone corridor | Admin |
| Tariff / partner rate card | Commercial authority for a quote | Admin-approved platform pricing or contracted partner terms |

**An LGA is not a service zone.** Selecting an LGA must not automatically mark an address serviceable, create a route, select a hub, or produce a price. One LGA may contain multiple service zones; a service zone is not required to map one-to-one to an LGA. A service zone can be associated with an LGA for administration/reporting, but its polygon and effective availability determine operational coverage.

The backend resolves pickup and destination coordinates against active service-zone polygons. It rejects no-match, invalid-boundary and ambiguous-overlap cases. It persists the server-resolved zone IDs. Client-provided zone IDs are optional compatibility hints only and must match the server's resolution.

### Reference-data facts and current gap

- The backend has a source-attributed Nigeria reference dataset for 1 country, 37 state-level units and 774 LGAs/FCT Area Councils.
- The backend has ADMIN-only CRUD for countries, states and LGAs.
- The backend's public service-zone listing returns active zones and their state/LGA labels, but it is not a complete state/LGA directory.
- The sender booking page currently asks for pickup and destination address text, geocodes those addresses, and submits coordinates. It does **not** provide a dependent State → LGA suggestion/selection step.
- The current geography list endpoints are under the ADMIN geography router. They are not a suitable customer-facing lookup contract.

**Confirmed gap:** add read-only customer geography lookup endpoints and wire them into the sender route step. This is a frontend + backend contract change, not a new geography seed exercise.

### Required sender location UX

For both pickup and destination, independently:

1. Country is Nigeria for the initial launch flow.
2. Sender selects a State/FCT from the canonical reference list.
3. LGA suggestions load from that selected state only. Changing the state clears the previously selected LGA.
4. Sender selects an LGA, then enters/selects a precise street address or landmark using Google Places autocomplete.
5. The selected place provides canonical formatted address and coordinates; the UI shows a map/location confirmation where available.
6. State/LGA selection is administrative context and a consistency hint, not proof of coverage.
7. The backend resolves the coordinates to a service zone and checks active parent geography and effective `PARCEL_DELIVERY` availability. If the resolved zone's state/LGA conflicts with the sender's declared administrative selection, reject with a clear location mismatch and require correction.
8. If the location is outside coverage, ambiguous, or the service is unavailable, preserve the form and explain that the location cannot currently be served. Do not silently substitute a nearby LGA or zone.

Do not force the sender to know a service-zone name or ID. Do not expose the Admin service-zone catalogue as the primary location picker.

### Proposed read-only lookup contract (not yet implemented)

- `GET /api/v1/geography/states?countryCode=NG`
- `GET /api/v1/geography/lgas?stateId=<state-id>`

These endpoints should return canonical IDs, codes and names, with state activity metadata where useful. The LGA query must be scoped to exactly one selected state. They are reference lookups, not coverage endpoints; the response must not label an LGA as serviceable merely because it exists.

The booking request should carry the selected State/LGA as untrusted location assertions (IDs or canonical codes) alongside the resolved address and coordinates. The backend must compare those assertions with its coordinate-resolved service zone's state/LGA relation. It must never use the assertions to choose a zone. Persist canonical zone IDs from server resolution; do not trust a client-supplied service-zone ID.

---

## 3. End-to-end workflow sections

### WF-00 — Reference geography bootstrap

**Actor:** deployment/operator, then Admin  
**Purpose:** make canonical geography available without activating logistics coverage.

1. Seed Nigeria, 37 state-level units and 774 LGAs/Area Councils from the attributed dataset.
2. Run the seed in dry-run mode first; explicitly confirm the target database before apply.
3. Verify counts, parent relationships and code/name consistency.
4. Admin reviews which states are enabled for platform operations.
5. Do not create service zones, availability, hubs, routes or rates as a side effect of reference seeding.

**Current status:** seed tooling and source data exist; the repository records hosted staging seed application/verification. Reconfirm the target environment before any future seed or activation.  
**References:** [Nigeria geography reference data](nigeria-geography-reference-data.md).

### WF-01 — Admin defines service geography

**Actor:** ADMIN  
**Purpose:** configure the geographic limits of actual service.

1. Select a canonical State and, where applicable, LGA.
2. Create or update a Service Zone and draw/review its Polygon/MultiPolygon boundary.
3. Activate the zone only after its parent geography and boundary are valid.
4. Configure effective-dated `PARCEL_DELIVERY` availability.
5. Run the zone-readiness audit. Resolve missing/invalid boundaries, inactive parent geography, missing availability, missing pricing and active overlaps.
6. Confirm the boundary represents an operationally defensible service area.

**Boundary:** zone activation is not route approval, price approval, driver capacity or dispatch authorization.  
**Current status:** Admin geography/service-zone CRUD, boundary editor and readiness audit are implemented; staging/operational acceptance remains a separate gate.  
**References:** [GEO-03 coordinate resolution](geo-03-coordinate-service-zone-resolution.md), [GEO-04 readiness audit](geo-04-service-zone-readiness-audit.md).

### WF-02 — Admin defines routes and commercial terms

**Actor:** ADMIN  
**Purpose:** establish what journeys can be quoted and the source of each price.

1. Approve directed origin-zone → destination-zone corridors. Reverse direction is a separate decision.
2. For platform-operated local direct routes, publish a versioned tariff matching package category, weight band, currency, effective period and configured dimension ceilings.
3. Store customer transport charge, platform charge and driver payout independently. Driver payout is private and is not calculated as a residual from the customer charge.
4. For partner routes, activate a verified partner, effective agreement and rate card with complete package coverage.
5. For hub-assisted routes, ensure every required pickup, inter-hub, handling and final-mile leg has an approved operational pricing source.
6. Do not publish a quoteable route when any required leg has no valid pricing source.

**Boundary:** a tariff or partner rate card is commercial authority only. It does not prove capacity, dispatch eligibility or hub readiness.  
**Current status:** directed route pricing and partner commercial contracts exist; the remaining parity/documentation audit and live operational verification must be tracked in their dedicated pricing workstream.  
**References:** [Platform-operated route pricing](platform-operated-route-pricing.md), [hub-assisted operational tariffs](hub-assisted-operational-tariffs-design.md).

### WF-03 — Admin enables execution capacity

**Actors:** ADMIN, Partner OWNER, Hub Manager, Driver  
**Purpose:** ensure a quoted service can be executed by authorized operators.

1. Partner applies and is verified/activated under the partner lifecycle.
2. Partner owner manages only authorized partner memberships and associated hubs.
3. Hub applications are reviewed by Admin; approval and activation are separate transitions.
4. Admin grants explicit hub dispatch delegation and hub-scoped membership capabilities.
5. Drivers complete the required KYC tier, capability and document checks; vehicles must be eligible for the service.
6. Configure driver/service-zone coverage and confirm actual availability/location separately.
7. Confirm partner capacity, hub opening/receiving readiness and the required custody operators.

**Boundary:** a state/LGA, active zone, route tariff or configured driver coverage record is not proof that a driver is currently online, verified, vehicle-eligible or available. A hub's existence is not permission to receive a parcel.  
**Current status:** partner/hub/driver administration and core execution capabilities are implemented in stages; cross-role staging acceptance and some route-specific execution/finance workflows remain open. See the linked Admin, Driver and Execution Readiness documents.

### WF-04 — Sender creates a shipment request

**Actor:** authenticated sender  
**Purpose:** capture shipment intent and accurate facts.

1. Capture pickup and destination independently using the State → dependent LGA → address autocomplete flow defined above.
2. Confirm both selected places and coordinates.
3. Collect recipient name and phone.
4. Collect one or more package records: category, declared weight, dimensions where available, description and declared value where supported.
5. Mark package facts as customer-declared; do not represent them as physically measured.
6. Preserve the form and allow safe retry on validation, network or serviceability errors.

**Current status:** the guided booking wizard and coordinate-based backend service-zone resolution exist. Explicit sender State/LGA selection and public reference lookup are missing. The current UI uses address fields and geocoding without the requested dependent LGA suggestion.

### WF-05 — Backend validates location and parcel eligibility

**Actor:** Logistic Hub backend  
**Purpose:** establish canonical serviceability before a quote is offered.

1. Validate coordinates and canonical address facts.
2. Resolve pickup and destination independently against eligible service-zone polygons.
3. Require active country/state, active zone and effective parcel availability.
4. Reject invalid boundaries, no match, overlapping/ambiguous matches and inconsistent sender State/LGA assertions.
5. Persist only server-resolved service-zone IDs.
6. Validate package count, category, weight and dimensions against supported pricing rules. Missing required weight leads to measurement-required; do not fabricate an estimate.
7. Determine the route mode from authoritative geography and route configuration, not a client-supplied mode.

**Boundary:** the sender's LGA selection does not override polygon containment or availability. Geocoding success is not serviceability success.

### WF-06 — Route planning and quote assessment

**Actor:** Logistic Hub backend  
**Purpose:** return only complete, commercially valid delivery options.

Supported route families are assessed independently:

- **LOCAL_DIRECT:** platform-operated local route with explicit directed route availability and a matching active platform tariff.
- **END_TO_END:** contracted partner route with one effective rate card covering every package and the platform charge applied under the configured rule.
- **HUB_ASSISTED:** only when pickup, hub handling, inter-hub transport and final-mile components all have approved coverage and pricing.

For each offered option, retain route/leg plan, package assessment, pricing source/version, customer total, currency and expiry. Keep partner costs, internal margin and driver payout out of customer-facing resources.

If there is no complete valid option, return a clear unavailable/needs-review result. Never invent a price or silently fall back to a different execution model.

### WF-07 — Sender reviews and accepts a quote

**Actor:** sender  
**Purpose:** bind customer consent to one exact quote version.

1. Show pickup/destination, recipient, parcel facts, route summary, customer-facing price components, expiry and any measurement assumptions.
2. Sender selects one option and accepts its exact ID/version.
3. Backend rechecks expiry, route, endpoint serviceability, agreement/rate card, tariff identity/version and all amounts.
4. If route or commercial terms changed, reject acceptance and require a fresh quote and renewed consent.
5. Acceptance is idempotent; replay must not create duplicate bookings, legs or financial records.

**Boundary:** quote acceptance is not payment confirmation, driver assignment, dispatch or custody transfer.

### WF-08 — Booking commitment, payment and dispatch

**Actors:** sender, backend, driver/partner operations  
**Purpose:** move an accepted shipment into execution without crossing financial or authority boundaries.

1. Create/recover the booking using an idempotency key and the accepted quote snapshot.
2. For platform-priced local direct execution, request matching only through the authorized route-specific workflow.
3. Driver acceptance rechecks KYC, capability, documents, vehicle, location, availability, zone coverage, route state and fixed payout snapshot.
4. Where payment is enabled by an approved release, initialize payment only for the correct assignment/amount and update state only from verified provider events.
5. Dispatch only after the relevant payment/release authorization and operational gates pass.

**Current release boundary:** payment checkout/initialization is currently documented as disabled for the live customer flow. Do not expose a working checkout or claim payment is complete. Re-enable only through a separate, explicitly approved and verified release. Fixed payout acceptance and a pending payout record are not a bank transfer.

### WF-09 — Multi-leg fulfilment, hubs and custody

**Actors:** assigned drivers, partner operators, hub operators  
**Purpose:** execute the plan while maintaining custody accountability.

1. A booking may contain one or more delivery legs. Do not assume one booking equals one driver or one leg.
2. A local direct route may use one pickup/final delivery leg.
3. An interstate route may use pickup, origin hub intake, inter-hub transport, destination hub receipt and final-mile delivery, depending on the approved plan.
4. Each leg has its own origin/destination, operator assignment, status and timestamps.
5. Every hub handover is a two-party, auditable release/receipt event. The releasing party cannot confirm receipt on behalf of the receiver.
6. Tracking is a read-only customer projection of verified booking, leg, assignment and custody events.

**Boundary:** Admin oversight does not grant Admin the right to perform customer, driver, partner or hub custody actions.

### WF-10 — Delivery confirmation and exception handling

**Actors:** driver, recipient/sender where supported, support and operations  
**Purpose:** close delivery accurately or route failures into controlled recovery.

1. Delivery completion requires the configured proof/verification path; a driver status update alone must not bypass verification.
2. Failed delivery, damage, delay, stop request, return request and custody discrepancy are distinct events with reason/evidence and ownership.
3. A return request is not proof that the parcel has physically returned.
4. Recovery/reassignment and hub disposition must use explicit capabilities and preserve custody history.
5. Customer support can review and coordinate cases but must not impersonate the operational actor.

### WF-11 — Financial close-out and reconciliation

**Actors:** Finance/Admin, partner operations  
**Purpose:** reconcile obligations without pretending a ledger entry is a transfer.

1. Record verified customer payment only after provider confirmation.
2. Record partner/driver payable from the accepted commercial/execution snapshot and verified completion.
3. Record adjustments, refund requests, approvals and reconciliation differences with actor/reason/audit evidence.
4. Keep refund review separate from refund execution.
5. Keep payable/settlement-batch review separate from external payout execution.
6. Do not mark a payable settled until an actual supported settlement process confirms it.

**Current status:** Admin refund review and read-only reconciliation surfaces exist; payment checkout and external payout execution remain gated/disabled.

### WF-12 — Admin operational oversight and support

**Actor:** ADMIN / authorized SUPPORT  
**Purpose:** observe, administer and resolve platform-level issues.

Admin workspace responsibilities include user/account controls, partner and hub lifecycle, geography/service-area configuration, route/pricing configuration, operational visibility, audit logs, support and finance review.

Admin does not gain customer booking, driver dispatch, partner assignment or hub custody authority merely by having the ADMIN role. Each operational mutation requires the specific role/capability and an audited backend command.

---

## 4. Ownership and trust-boundary matrix

| Data / decision | Sender or integrator may submit | Logistic Hub backend owns | Admin configures |
|---|---|---|---|
| Address text and selected place | Yes | Validates/normalizes and resolves coordinates | No |
| State and LGA | Selects canonical reference values as assertions | Checks consistency against resolved geography | Maintains reference records |
| Coordinates | Selected place coordinates | Authoritative service-zone resolution | Maintains zone boundaries |
| Service-zone ID | No authority; legacy hint only | Resolves and persists canonical ID | Defines zone |
| Service availability | No | Enforces current effective state | Enables/disables with audit |
| Route mode/legs/hubs | May express preferences only where contract allows | Plans and persists feasible route | Configures approved network and operational assets |
| Package facts | Declares known facts | Validates eligibility and records assessment state | Defines accepted pricing constraints |
| Price/rate/payout | Cannot submit authoritative values | Assesses, snapshots and enforces | Approves tariffs and partner terms |
| Quote acceptance | Accepts/rejects exact option/version | Revalidates and commits | No |
| Driver/partner/hub assignment | No | Enforces authorized assignment workflow | Provisions/authorizes capabilities |
| Payment/settlement state | May initiate an allowed customer action | Verifies provider events and records ledger state | Reviews/reconciles under finance permissions |
| Custody | No operational custody assertion except supported recipient confirmation | Maintains custody event history | Oversees; does not impersonate operators |

---

## 5. Remaining work — ordered implementation sections

The following is the implementation queue. Each item should be a focused branch/PR with contract tests and updated status. Do not combine the sender LGA UX with unrelated finance or driver work.

### SFW-01 — Public State/LGA lookup contract

- [ ] Add read-only state lookup scoped by country code.
- [ ] Add read-only LGA lookup scoped by selected state ID.
- [ ] Keep lookup responses separate from service-zone coverage responses.
- [ ] Add tests for unknown country/state, empty result and correct parent scoping.
- [ ] Update OpenAPI and backend API documentation.
- [ ] Preserve ADMIN-only mutation routes.

### SFW-02 — Sender State → LGA → address experience

- [ ] Add independent pickup and destination State selectors.
- [ ] Load LGA suggestions only after a State is selected.
- [ ] Clear dependent LGA/address confirmation when State changes.
- [ ] Add searchable LGA options for long lists; support keyboard/mobile selection.
- [ ] Keep Google Places autocomplete for exact address and coordinates.
- [ ] Show selected State/LGA alongside canonical address before continuing.
- [ ] Preserve form state and provide explicit no-match/provider-unavailable states.

### SFW-03 — Backend administrative-location consistency

- [ ] Extend booking location input with optional canonical State/LGA assertions.
- [ ] Resolve the coordinate to the service zone first.
- [ ] Compare the State assertion with the resolved zone's State, and compare the LGA assertion only when the resolved zone has an explicit LGA relation; never use either assertion to select a zone.
- [ ] Return stable mismatch errors and add pickup/destination regression tests.
- [ ] Persist only canonical backend geography/zone references.

### SFW-04 — Complete shared partner-rate assessment parity

- [ ] Verify customer and integration partner-rate paths use the same domain assessment.
- [ ] Add parity tests for currency, package eligibility, rate-card choice, ambiguity and snapshots.
- [ ] Preserve existing commercial outputs; no silent repricing.

### SFW-05 — Quote-to-booking acceptance and stale-state verification

**Implementation:** backend PR #222 adds acceptance-time route snapshot, currency, pricing-source/version, package snapshot and amount revalidation. backend CI run #43992127042 passed; staging acceptance remains pending; see [SFW-05 implementation contract](sfw-05-quote-acceptance-stale-state.md).

- [ ] Verify all route modes revalidate serviceability, route, agreement, rate-card/tariff version and amounts at acceptance.
- [ ] Verify quote expiry, idempotent replay and concurrent acceptance.
- [ ] Verify customer and generic integration paths return consistent conflict semantics without sharing ownership/authentication.

### SFW-06 — End-to-end operational acceptance

- [ ] Validate local direct journey from accepted quote through authorized driver acceptance and delivery verification.
- [ ] Validate interstate multi-leg route, origin/destination hub custody and final-mile completion.
- [ ] Validate partner end-to-end route and exception/recovery paths.
- [ ] Validate support, refund review and financial reconciliation boundaries.
- [ ] Keep payment and external payout gates disabled unless separately approved.

### SFW-07 — Staging and release acceptance

- [ ] Confirm reference geography and service-zone boundaries in the intended staging database.
- [ ] Run Admin readiness checks and resolve blockers/overlaps.
- [ ] Run sender flows for covered, uncovered, ambiguous and mismatched State/LGA locations.
- [ ] Run cross-role tests for sender, driver, partner, hub operator, SUPPORT and ADMIN.
- [ ] Record deployed commit, environment, test evidence and outstanding blockers.
- [ ] Do not label merged code as production-ready without this evidence.

---

## 6. Definition of done

A workflow section is complete only when:

- Backend contract, validation, authorization and state transitions match the documented behavior.
- The frontend uses canonical reference IDs and does not authoritatively decide coverage, price, route, assignment, payment or custody.
- Loading, empty, validation, unavailable, conflict, forbidden, network and retry states are covered.
- Mutations are idempotent where required and preserve exact retry semantics.
- Unit/integration tests cover success, stale-state, unauthorized and conflict paths.
- Typecheck, build, lint and CI pass where applicable.
- OpenAPI, this workflow README and relevant feature docs are updated.
- Staging evidence is recorded separately from code/CI completion.

## 7. Related documents

- [Nigeria geography reference data](nigeria-geography-reference-data.md)
- [GEO-03 coordinate-to-service-zone resolution](geo-03-coordinate-service-zone-resolution.md)
- [GEO-04 service-zone readiness audit](geo-04-service-zone-readiness-audit.md)
- [Platform-operated route pricing](platform-operated-route-pricing.md)
- [Customer shipment quote lifecycle](customer-shipment-quote-lifecycle.md)
- [Hub-assisted operational tariffs](hub-assisted-operational-tariffs-design.md)
- [Generic Logistics Integration API](integrations/generic-logistics-integration-v1.md)
- [Admin & Hub Management audit](admin-hub-management-audit.md)
- [Driver & Vehicle Operations README](driver-vehicle-operations-readme.md)
