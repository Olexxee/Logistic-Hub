# SFW-04A — Shared contracted partner-rate assessment

**Status:** Merged and implemented on main (SFW-04A/B; parity regression coverage added in SFW-04C).  
**Scope:** Consolidate END_TO_END contracted partner-rate matching for customer shipment quotes and integration quote sessions.  
**No schema migration:** This change extracts existing pricing behavior into a read-only shared assessment service.

## Shared boundary

`src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js` owns:

- Active, effective platform pricing-rule lookup, preferring the exact origin service-zone rule over the global rule.
- Active partner-rate lookup for the exact directed service-zone corridor, parcel-delivery service, currency and requested package categories.
- Eligibility constraints across active rate cards, active agreements, and active verified partners.
- Exact per-package matching using the shared package weight/dimension matcher.
- Whole-rate-card coverage: every package must match exactly one rate in the same card.
- Deterministic candidate ordering by total customer charge, then rate-card ID.
- A stable package-level rate snapshot and separate transport/platform/customer totals.

The service is read-only. It does not create quotes, persist options, accept terms, select a partner for execution, or change payment behavior.

## Caller responsibilities

- Customer shipment quotes persist one selected candidate in the existing `ShipmentQuote` contract and revalidate it on acceptance.
- Integration quotes expose up to ten available rate-card options and persist them in the existing integration quote-session contract. Option acceptance rebuilds the same assessment and revalidates the selected option.
- Each caller retains its own authorization, idempotency, lifecycle, response DTO and error mapping.

## Trust and pricing boundaries

- Callers must pass server-resolved pickup and destination service-zone IDs. Sender State/LGA assertions and client-supplied zone hints are not tariff selectors.
- The corridor is directed: origin and destination order is significant.
- No partial card coverage is accepted.
- No matching rate or ambiguous per-package match produces no quote.
- The platform connection fee prefers an active exact-origin PricingRule and falls back only to the active global PricingRule when no exact-origin rule exists. It never falls back to a different origin zone, direct-route tariff, hub-assisted tariff or manually negotiated amount.
- All monetary values remain integer minor units.
- Driver payouts and internal execution costs are not added to customer-facing partner transport totals.

## Acceptance checks

- Customer and integration callers invoke the same assessment function with the same route, package facts, currency and timestamp.
- Both paths select candidates in the same deterministic order.
- Incomplete or ambiguous rate cards cannot produce a quote.
- Missing package weight requires measurement without querying rates.
- Missing platform connection pricing fails closed.
- Existing customer quote acceptance and integration option acceptance revalidate the same current partner rates.
- Existing direct-route and hub-assisted tariff engines remain separate and unchanged.
