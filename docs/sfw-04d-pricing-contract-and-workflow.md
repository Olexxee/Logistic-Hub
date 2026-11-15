# SFW-04D — Pricing contract and workflow boundaries

**Status:** Documentation reconciled against the merged SFW-04A/B shared assessment and SFW-04C caller-parity tests on `main`.
**Scope:** Define the implemented pricing-source selection, caller behavior, quote acceptance/revalidation, and operational boundaries.
**Change class:** Documentation only. No pricing behavior, schema, tariff, route activation, payment, dispatch, or settlement changes.

## 1. Authority and trust boundaries

- The backend resolves pickup and destination service zones from coordinates. Client-supplied zone hints and sender State/LGA assertions are not pricing authority.
- Route resolution determines the route mode. A route mode selects a pricing engine; a pricing engine must not silently fall through to another engine.
- Package category, positive whole-gram weight, and any supplied dimensions are the facts used for package-rate matching. Missing weight returns `REQUIRES_MEASUREMENT`; no estimated weight is invented.
- Customer charges are separate from internal execution costs and driver payout. Customer-facing quote responses do not expose driver payout.
- Money is integer minor units: BigInt in service calculations/persistence and integer minor-unit strings at API boundaries. No floating-point arithmetic.
- A published tariff or a valid quote is not proof of driver capacity, dispatch authorization, payment release, or settlement execution.

## 2. Route-mode pricing contract

| Route mode | Pricing authority | Customer charge composition | Current boundary |
|---|---|---|---|
| `LOCAL_DIRECT` | Platform directed-route tariff | Per-package customer transport tariff + platform charge | Requires explicit directed route availability and exactly one active matching tariff for each package. No partner-rate or legacy fallback. |
| `HUB_ASSISTED` | Platform operational tariffs for the resolved multi-leg plan | Priced operational leg charges + applicable platform charge | Every required leg/handling component must be priced. Missing coverage fails closed. Operational readiness and dispatch remain separate gates. |
| `END_TO_END` | Contracted partner rate card plus platform connection fee | Sum of selected partner transport rates for all packages + one platform connection fee | One active verified partner, agreement and rate card must cover every package on the same directed corridor. No partial-card aggregation. |

These are separate tariff engines. Do not consolidate their underlying rate models or introduce cross-mode fallback pricing.

## 3. END_TO_END contracted partner-rate assessment

The shared read-only service is `src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js`. Both ordinary customer shipment quotes and generic integration quote sessions call `assessEndToEndPartnerRates` with the server-resolved directed corridor, normalized package facts, currency and evaluation timestamp. The parity test compares the selected agreement/card, currency, transport/platform/customer totals, and normalized per-package rate references/amounts/transit estimates; it does not assert byte-identical persistence snapshots or response DTOs.

### Partner eligibility and matching

A candidate requires:
- An active partner with `verificationStatus=VERIFIED`.
- An active agreement and active rate card, both effective at assessment time and in the requested currency.
- Active partner rates for `PARCEL_DELIVERY`, the exact directed origin/destination zone pair, and each requested package category.
- Exactly one matching rate per package within that card, using the shared weight/dimension matcher.
- Complete coverage of every package by that single rate card.

A card that covers only some packages is rejected. Rates from different partners/cards are never combined to manufacture a complete quote. Multiple matching rates for one package make that card ineligible rather than allowing an arbitrary selection.

### Platform connection fee

The platform connection fee is sourced from an active `PricingRule` for `PARCEL_DELIVERY` and the requested currency. The service prefers the rule scoped to the exact origin service zone; if absent, it uses the active global rule (`serviceZoneId=null`). It does not fall back to a different origin zone, a direct-route tariff, a hub-assisted tariff, or a manually negotiated amount.

If neither the exact-origin nor global rule exists, the assessment returns `REQUIRES_OPERATIONAL_PRICING`. The integration caller maps this condition to `INTEGRATION_PLATFORM_PRICING_UNAVAILABLE`; the customer caller returns a non-quoted assessment. This is a connection fee, not a partner transport rate and not a driver payout.

### Candidate ordering and snapshots

- Each candidate's transport charge is the sum of its matched package rates.
- Its customer total is transport charge plus the platform connection fee, applied once per quote.
- Candidates are ordered by total customer charge, then rate-card ID for deterministic ties.
- The shared assessment returns all complete candidates in that order. The integration caller exposes at most ten options; the ordinary customer caller offers the first (lowest-priced) candidate.
- The shared assessment builds a full package snapshot including package facts, matched rate ID/version, amount and transit estimate. The customer quote persists that full snapshot plus partner/rate-card and platform PricingRule identifiers/versions. The integration session persists package facts separately and its option stores the rate-linkage/amount subset needed for revalidation, alongside agreement/card IDs and the route snapshot. Do not describe the two persisted DTOs as identical.

## 4. Caller-specific lifecycle

### Ordinary customer shipment quote

1. The customer quote service resolves zones and route mode server-side.
2. It invokes the pricing engine selected by that route mode.
3. For `END_TO_END`, it persists the first deterministic shared candidate as an `OFFERED` versioned `ShipmentQuote`. The customer assessment is `DECLARED`; the persisted quote is the commercial offer.
4. Acceptance requires an unexpired offered quote and a draft booking. The service resolves the route again and reruns the shared partner assessment.
5. The current best candidate must still match the quote's agreement, partner rate, total and package-rate snapshot. If the underlying commercial terms changed or coverage disappeared, acceptance fails with `PARTNER_RATE_CHANGED`; the customer must request a fresh quote.
6. The accepted booking stores a pricing snapshot including the full matched package snapshot and partner/platform pricing identifiers and versions. It does not expose internal payout values for the partner-rate path.

Customer quote and acceptance behavior remains customer-authenticated and customer-owned. The shared service does not own customer authorization, quote versioning, persistence, or response DTOs.

### Generic integration quote session

1. The integration service validates the client/billing agreement and package facts, resolves the route, then invokes the same route-mode engine.
2. For `END_TO_END`, it persists up to ten ordered partner-rate options in the integration quote session. Integration-specific billing agreement, external reference, idempotency, response DTO and option lifecycle remain in the integration module.
3. Option acceptance revalidates the billing agreement version/currency, expiry, coordinate-resolved service zones, route snapshot, persisted package facts, selected partner agreement/rate card, per-package rate references/amounts and all charge totals. It rebuilds the shared assessment; do not imply that the integration option stores the same full internal snapshot as a customer ShipmentQuote.
4. A changed route or commercial snapshot rejects selection and requires a fresh quote. Idempotent replay remains scoped to the integration client's operation and key.

The integration caller's public contract is not made identical to the customer API. Parity means equivalent route/package/currency/time inputs produce the same END_TO_END candidate economics and package snapshots—not identical response shapes or lifecycle state.

## 5. What SFW-04A/B/C establishes

- **04A/B — shared assessment:** the duplicate END_TO_END partner-rate matching and arithmetic were consolidated into one read-only service.
- **04C — caller parity:** tests verify equivalent customer and integration inputs select the same contracted card/agreement, currency, transport charge, platform fee, customer total and normalized package rate references/amounts/transit estimates. The caller-specific persisted snapshots remain different.
- **Fail-closed regression:** tests verify both callers reject a scenario where package coverage is split across different cards and no single card covers the complete shipment.
- **Non-regression boundary:** `LOCAL_DIRECT` and `HUB_ASSISTED` tariff engines remain separate and are not rewritten by SFW-04A/B/C.

## 6. Explicit non-goals and operational gates

This contract does not:
- Create or publish partner rate cards, PricingRules, platform tariffs, or route availability.
- Enable a route, infer corridor availability from endpoint zones, or claim that a quote is dispatchable.
- Authorize driver assignment, hub custody, payment collection/release, partner payout, or bank settlement.
- Permit mixing partner rates across cards or partners to fill coverage gaps.
- Replace the customer or integration caller's own authentication, idempotency, persistence, expiry, or acceptance rules.
- Convert the platform connection fee into a per-package fee; it is applied once to the quote.

A no-coverage or missing-pricing assessment is an operational/configuration gap, not permission to invent a price. Operations must configure and approve the appropriate commercial inputs before a route can be offered.

## 7. Source of truth

Implementation:
- `src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js`
- `src/modules/parcels/customer-shipment-quotes.service.js`
- `src/modules/integrations/integration-quote.service.js`

Regression coverage:
- `test/end-to-end-partner-rate-assessment.service.test.js`
- `test/end-to-end-partner-rate-parity.test.js`

Related contracts:
- [SFW-04A shared assessment](sfw-04a-shared-partner-rate-assessment.md)
- [Platform-operated route pricing](platform-operated-route-pricing.md)
- [Customer booking unified pricing audit](customer-booking-unified-pricing-contract.md)
- [Generic logistics integration contract](integrations/generic-logistics-integration-v1.md)
