# Customer delivery option selection contract

## Status

DO-01 is partially implemented on this branch. A single END_TO_END assessment can now persist every complete eligible partner rate-card candidate as a sibling quote option. The current route planner still selects one route topology per assessment, so cross-mode comparison (LOCAL_DIRECT versus END_TO_END versus HUB_ASSISTED) is not implemented yet. This is an incremental backend slice, not a completed customer option picker.

### Implemented in this slice
- Added nullable `ShipmentQuote.assessmentGroupId` and a supporting index.
- Each quote assessment gets one opaque group ID; each candidate remains an independently addressable quote ID.
- Existing offered quotes are superseded immediately after the booking is conditionally locked for reassessment, including when the new assessment is unavailable or produces no candidates. The transition and assessment persistence share one serializable transaction.
- Every eligible partner rate-card candidate is persisted with a unique booking-scoped quote version.
- The quote response includes `assessmentGroupId` and `options[]`; `quote` remains as a temporary first-option compatibility alias.
- Customer quote views expose safe route mode and option title, not partner identity or internal snapshots.
- Acceptance revalidation locates the exact selected partner candidate instead of blindly revalidating the cheapest candidate, then supersedes its unselected siblings in the same transaction.
- An assessment with no eligible candidates is persisted as `UNAVAILABLE` with reason `NO_ELIGIBLE_OPTIONS`; it returns an empty `options` array and no quote.
- Added a focused persistence test for a two-candidate partner assessment.

### Not yet implemented
- Enumerating multiple route topologies in one assessment.
- Customer selection UX and an explicit selected-option request contract beyond the existing quote ID acceptance route.
- Concurrent acceptance race coverage and full API-level tests.

## Current backend behaviour (audited on 2026-11-26)

- `POST /api/v1/parcel-bookings/:bookingId/quotes` creates a quote for a draft parcel booking.
- The quote service resolves one delivery route through `resolveDeliveryRoute`.
- The route planner currently chooses one topology: `LOCAL_DIRECT`, `END_TO_END`, or `HUB_ASSISTED`.
- For platform-operated local routes, tariff assessment returns a single platform-rate option.
- For contracted end-to-end routes, `assessEndToEndPartnerRates` returns multiple complete rate-card candidates; this branch now persists each candidate as a sibling quote within one assessment group.
- For hub-assisted routes, the service assesses a complete operational tariff plan separately. The quote is not dispatch-ready merely because it is priced; its execution readiness remains distinct.
- Quote acceptance re-resolves and compares the route snapshot, revalidates the relevant tariff/rate snapshot, accepts one quote, and creates the delivery legs transactionally.
- The customer currently has no explicit request field to choose a delivery mode or partner, and no response representing a set of alternative delivery options.

## Domain vocabulary

- **Delivery option**: a complete, customer-selectable fulfilment proposition with one price and one immutable execution-plan snapshot.
- **Route mode**: the execution strategy for the option: `LOCAL_DIRECT`, `END_TO_END`, or `HUB_ASSISTED`.
- **Delivery leg**: a backend-generated segment of the selected plan. A leg is not a customer selection primitive.
- **Execution actor**: the platform driver, contracted partner, or operational actor responsible for a leg.
- **Quote**: the time-limited price and plan commitment selected by the customer.

Customers select a delivery option, not individual legs, hubs, partner assignment records, or arbitrary combinations of leg types.

## Required assessment algorithm

1. **Resolve facts server-side**
   - Load the sender-owned draft booking and package facts.
   - Resolve pickup and destination coordinates to active service zones.
   - Validate package category, weight, and dimensions.
   - Ignore client-supplied zone IDs, route modes, partner IDs, hub IDs, tariff IDs, prices, and payout values as authorities.

2. **Enumerate feasible route topologies**
   - Evaluate each route mode independently; do not let the current single-result route planner silently decide the only customer-visible choice.
   - `LOCAL_DIRECT` is eligible only when a platform-operated directed corridor is enabled and a unique active platform tariff covers every package.
   - `END_TO_END` is eligible only when one active verified partner rate card covers every package on the directed corridor and the required platform connection charge is valid.
   - `HUB_ASSISTED` is eligible only when the origin/destination hubs are active, verified, package-eligible, and the full pickup, inter-hub, handling, and final-mile plan has complete operational pricing. Pricing alone must not be represented as dispatch readiness.
   - A route mode with missing coverage, ambiguous tariff, missing measurements, or incomplete operational pricing is excluded from selectable options and returned only as a safe non-bookable assessment reason where appropriate.

3. **Build a complete candidate per feasible option**
   - Each candidate contains a server-generated opaque option/quote ID, route mode, customer-safe title/description, currency, total customer charge in minor units, customer-visible charge breakdown, transit estimate only when grounded, expiry, and immutable route-plan snapshot.
   - Internal driver payout, partner commercial terms, tariff-selection internals, and risk/operational reasons are never exposed in the customer response.
   - Partner candidates may be compared by customer charge and grounded service characteristics. Do not expose partner identity unless the product explicitly approves that disclosure.
   - Do not invent ETA, capacity, pickup promises, or availability.

4. **Customer selects one candidate**
   - Selection references an issued option/quote ID. The client cannot submit its own route mode, topology, legs, hub IDs, or price.
   - The server binds the selection to the authenticated sender, booking, package-facts version, route snapshot, tariff/rate versions, currency, and expiry.
   - The customer may compare options without creating multiple bookings.

5. **Accept transactionally**
   - Re-resolve coordinates and package facts.
   - Recompute the selected candidate against current corridor availability, hub eligibility, rate-card/tariff versions, price, and execution constraints.
   - Reject with a specific conflict if the selected option changed or expired; never silently substitute another option or reprice it.
   - Mark exactly one option accepted and supersede/reject sibling options in the same transaction.
   - Persist the immutable accepted quote and route snapshot, then generate delivery legs from that snapshot.
   - Preserve idempotency and existing booking ownership checks.

6. **Track the generated plan**
   - The customer tracking API reads the accepted route mode and generated legs.
   - It must not imply progress from planned legs, readiness assessments, or quote acceptance alone.

## Persistence and API design constraints

- Prefer one booking-scoped quote-assessment operation that returns multiple independently identified options; do not create one draft booking per route alternative.
- `ShipmentQuote.assessmentGroupId` groups sibling candidates from one assessment. Booking-scoped quote versions remain unique. A new assessment supersedes outstanding offers from older assessment groups; accepting one option supersedes the other offers in its group.
- Ensure a database constraint or transaction-level invariant prevents accepting more than one option for a booking.
- Store the route mode and full route snapshot on each option. Acceptance must use the selected option's pinned snapshot.
- Use integer minor units / BigInt internally and strings at API boundaries.
- Keep platform tariff pricing, contracted partner pricing, and hub operational pricing separate; unify their candidate envelope, not their underlying commercial calculations.

## Implementation sequence

### DO-01 — Quote option domain and persistence
- [x] Inspect `ShipmentQuote` schema constraints, quote versioning and existing lifecycle tests.
- [x] Add a booking-scoped assessment group and persist multiple complete partner-rate candidates.
- [x] Keep sibling options offered together and supersede older assessment groups.
- [x] Revalidate the exact selected partner candidate during acceptance.
- [x] Add a focused test for persistence of two candidates in one group.
- [x] Add service-level tests for no eligible rates, empty candidate sets, and acceptance/supersession of a non-first candidate.
- [ ] Add ownership and concurrent acceptance race coverage.
- [ ] Run focused and full backend tests locally.

### DO-02 — Route topology enumeration and explicit option selection
- Enumerate every independently feasible route topology in one assessment (without trusting client-supplied modes).\n- Accept only a selected quote/option ID.
- Revalidate the selected snapshot transactionally.
- Enforce one accepted option per booking and deterministic sibling state transitions.
- Test expiry, changed tariff, changed route, duplicate acceptance, concurrent acceptance, and idempotent replay.

### DO-03 — Customer UI
- Show options only after address and package facts are complete.
- Present price and customer-safe service characteristics before confirmation.
- Do not show internal legs as a picker. After selection, show a concise route summary; after acceptance, show the generated legs in tracking.
- Keep a clear distinction between a priced plan and an executable/dispatch-ready plan.

## Explicit non-goals

- Customers do not choose individual delivery legs or construct hub sequences.
- Customers do not select internal drivers or operational payees.
- No route is made available merely because its geography exists or a hub is nearby.
- No estimated prices, hidden fallback tariffs, fabricated ETAs, or automatic route substitution.
- No production route/tariff activation is part of this work.
