# SFW-05 — Customer quote acceptance and stale-state integrity

**Status:** Backend implementation merged in PR #222; backend CI run #43992127042 passed. Frontend implementation merged in PR #92. Staging acceptance remains pending. Subsequent quote reload/recovery and customer-safe response alignment were merged in backend PR #284 and frontend PR #146; backend PR #284's GitHub Actions run was blocked by repository billing, so that CI result is not verified.  
**Scope:** Backend acceptance-time revalidation for customer `ShipmentQuote` records.  
**Change boundary:** No tariff values, route availability, payment activation, dispatch automation or financial transfer behavior is changed.

## 1. Acceptance contract

A customer accepts one exact commercial offer and its execution topology. A quote is not permission to substitute a newly resolved route, partner, rate card, tariff version, platform fee or price at acceptance time.

The backend must, inside the existing serializable acceptance transaction:

1. Confirm customer ownership, draft booking state, quote status and expiry.
2. Re-resolve pickup and destination coordinates against active parcel-delivery service zones.
3. Re-resolve the current delivery route and compare the complete route snapshot with the snapshot persisted on the offered quote.
4. Confirm quote currency still matches the booking currency.
5. Reassess the pricing source associated with the quote; do not fall through to another route-mode pricing engine.
6. Compare the current commercial identities, versions, package-rate snapshots and all customer/internal amounts against the exact offered snapshot.
7. Atomically claim the still-offered, unexpired quote, persist the accepted pricing snapshot and create the delivery-leg plan.
8. On any material difference, reject acceptance and require a newly issued quote and renewed customer consent.

## 2. Route topology revalidation

All three route modes now require an exact acceptance-time route snapshot match:

- `LOCAL_DIRECT`: remains a local direct route.
- `END_TO_END`: remains the same contracted partner route topology.
- `HUB_ASSISTED`: remains the same hub pair and three-leg topology.

This closes the gap where non-hub pricing branches could re-resolve a different route mode/topology but continue evaluating the original quote's pricing source. The comparison canonicalizes object keys before equality checks so PostgreSQL JSONB key ordering does not create false mismatches; array order remains significant.

## 3. Commercial snapshot revalidation

### LOCAL_DIRECT — platform route tariff

Acceptance requires the current assessment to match the offered quote's currency, package-rate snapshot (including tariff IDs/versions), customer transport charge, platform charge, customer total and internal driver-payout allocation. A route-mode or route-snapshot change is rejected before tariff acceptance.

### END_TO_END — contracted partner rate card

Acceptance requires the same partner, agreement, rate card and rate-card version; the same partner rate reference and package-rate snapshot; the same platform PricingRule ID/version; and identical currency, transport charge, platform fee and customer total. The shared assessment must still produce a complete eligible candidate.

### HUB_ASSISTED — platform operational tariffs

Acceptance requires the same route snapshot and a matching operational assessment signature, including currency, legs, handling and totals. The total, platform charge and transport charge must still equal the offered quote.

## 4. Conflict and replay behavior

- Expired, rejected, superseded or otherwise inactive quotes remain non-acceptable.
- A route or commercial change returns a conflict instructing the sender to request a fresh quote.
- The sender must explicitly accept the newly issued quote; acceptance is never silently transferred to a new version.
- An already accepted quote replay continues returning the persisted booking and delivery plan without creating duplicate legs or booking events.
- The acceptance transaction remains serializable and retains the conditional offered/unexpired quote claim.

## 5. Regression coverage

The review branch adds service-level regressions for both route-mode transitions:

- A previously offered `LOCAL_DIRECT` platform quote is rejected when the current route resolves as `END_TO_END`.
- A previously offered `END_TO_END` partner quote is rejected when the current route resolves as `LOCAL_DIRECT`.

Existing coverage remains for hub-assisted route changes, operational tariff changes, quote expiry and acceptance replay. Backend CI run #43992127042 passed; staging acceptance remains required before release sign-off.

## 6. Explicit non-goals

This work does not:
- change route selection policy or pricing calculations;
- create or activate service zones, corridors, tariffs, partner agreements or rate cards;
- make a quote proof of execution capacity or dispatch readiness;
- enable checkout, payment initialization, refunds, partner remittance or driver payouts;
- automate assignment, dispatch or hub custody.

Staging acceptance must still exercise real customer-owned bookings and role-separated access against the deployed backend and frontend.