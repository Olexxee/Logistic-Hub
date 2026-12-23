# Customer Transport Partners — audit and API contract

**Status:** Original public partner directory and price-comparison workflow implemented. GEO-14E backend PR #474 and customer frontend PR #189 are merged and deployed; canonical endpoint identity now flows into exact-LGA serviceability and directed-corridor pricing.
**Scope:** Customer-facing partner discovery and indicative route/package price comparison. This feature is informational and must not mutate or participate in parcel booking.

## 1. Executive decision

Introduce a customer-facing **Transport Partners** experience with two distinct capabilities:

1. A partner directory showing partners that have explicitly opted into public discovery and passed platform verification.
2. A route-and-package price comparison that shows eligible contracted partner options for the customer's exact declared shipment facts.

Do not publish a static, context-free price list. A PartnerRate is not a universal price: it is scoped to a directed service-zone pair, service type, parcel category, weight interval and optional dimensional ceilings, and is usable only through an active rate card and agreement. A price without those assumptions is misleading.

The first release is parcel-delivery only. Passenger rides, business logistics and hub-service tariffs are explicitly out of scope even though the partner rate validator accepts additional service types.

## 2. Existing implementation audit

### 2.1 Existing partner identity and governance

`TransportPartner` currently contains:
- `displayName`, `legalName`, contact name/email/phone
- operational `status` and `verificationStatus`
- verification timestamp and opaque `metadata`
- relations to agreements, hubs, members, assignments, settlements and cases.

There is no explicit public-listing consent, public description, public logo or public website contract. Do not serialize the existing admin partner object or `metadata` into a customer response. Legal identity, beneficiary identity and contact fields are private operational/compliance data.

### 2.2 Contracted transport pricing

The existing pricing chain is:
- `PartnerAgreement`: partner commercial agreement, status, currency and effective dates.
- `PartnerRateCard`: versioned, published/active rate card with currency and effective dates.
- `PartnerRate`: directed origin/destination service zones, service type, parcel category, weight range, optional maximum dimensions, integer-minor-unit transport charge and optional estimated transit minutes.

The shared `assessEndToEndPartnerRates` service is read-only and already:
- requires server-resolved, distinct service-zone IDs;
- requires complete package facts and positive whole-gram weights;
- checks an active platform `PricingRule` for the platform connection fee;
- checks active, verified partner + active agreement + active rate card and effective dates/currency;
- matches each package against exactly one rate within one rate card;
- rejects split coverage across cards/partners and ambiguous matches;
- computes package transport charges plus one platform connection fee;
- sorts candidates by total customer charge with deterministic tie-breaking;
- returns partner ID/name, agreement/card references, rate snapshots, transit estimates and integer amounts.

This is the correct shared pricing engine to reuse. Do not duplicate its matching or arithmetic.

### 2.3 Existing caller behavior

Ordinary customer booking quote flow:
- resolves route and selects a route-mode-specific pricing engine;
- for `END_TO_END`, persists only the first deterministic (lowest total) candidate as an `OFFERED` ShipmentQuote;
- acceptance reruns assessment and rejects if the selected partner, agreement, rate card, package rates or totals changed.

Generic integration quote flow:
- uses the same shared assessment;
- exposes up to ten partner options to an integration client;
- maintains its own session, billing agreement, idempotency and option-selection lifecycle.

The current ordinary customer quote DTO does not expose the partner's public identity or alternative candidates. Its quote display shows charge components, not partner comparison.

### 2.4 Existing admin governance

Admin routes already manage partner records, status/verification, agreements, rate cards, rate entries and publication. Rate-card publishing requires an active/effective agreement and active, verified partner. There is no customer-safe read API for partner profiles or partner rate comparisons.

### 2.5 Pricing mode boundary

The platform has separate pricing engines:
- `END_TO_END`: contracted partner rate card + one platform connection fee.
- `LOCAL_DIRECT`: platform-directed route tariff.
- `HUB_ASSISTED`: platform operational tariffs for the multi-leg plan.

Do not present partner rates as available for `LOCAL_DIRECT` or `HUB_ASSISTED` routes. Do not fall back from one pricing mode to another. A route mode is not a marketing label; it selects the pricing authority and execution plan.

## 3. Customer-facing feature contract

### 3.1 Directory

A partner is customer-discoverable only when all conditions hold:
- partner status is `ACTIVE`;
- verification status is `VERIFIED`;
- explicit public listing is enabled by an authorized admin/partner-publication workflow;
- partner has a non-empty approved public display name;
- public profile content passes validation and moderation;
- partner has at least one currently effective published parcel rate card for a corridor that can be represented in the directory.

The directory may show:
- approved public display name;
- approved logo and short description, if supplied;
- high-level service label: Parcel delivery;
- service coverage derived from active published parcel rates, summarized as origin/destination regions;
- a clear note that price depends on route and package details.

The directory must not show:
- legal name unless explicitly approved for publication;
- contact name, personal phone/email or beneficiary information;
- agreement references, rate-card IDs, raw rate IDs or internal notes;
- hub custody/handling entitlements, commission, partner payables or driver payouts;
- unsupported ratings, review counts, capacity, real-time availability or guaranteed delivery claims.

**Schema gap:** introduce explicit public-profile fields or a dedicated `TransportPartnerPublicProfile` model. Do not overload `metadata`. Suggested fields: `isPubliclyListed` (default false), `publicDisplayName`, `publicDescription`, `logoAssetUrl`, `websiteUrl`, `publishedAt`, `updatedAt`, `updatedByUserId`. Define whether admin approval or partner consent is required before implementing. Public visibility must be fail-closed.

### 3.2 Price comparison

Proposed customer-authenticated, read-only endpoint:

`POST /api/v1/customer/transport-partners/compare-prices`

Request concept:
- pickup coordinates;
- destination coordinates;
- one or more normalized package facts: category, positive whole-gram weight and optional dimensions;
- currency only if explicitly supported by the customer's selected market (NGN for the first Nigeria release).

Trust boundary:
- Resolve service zones from coordinates on the server.
- Never accept client service-zone IDs as pricing authority.
- Never accept partner IDs, agreement IDs, rate-card IDs, rate IDs, platform fee, or customer totals from the client.
- Validate coordinate ranges, package count, package category, weight, dimensions and maximum request size.
- Do not infer missing weight or dimensions.

The service must:
1. Resolve the directed service zones.
2. Resolve the same route mode/eligibility rules used by parcel booking.
3. Return a non-quoted result when the route is not eligible for `END_TO_END`; do not force partner pricing over a platform-operated route.
4. Call `assessEndToEndPartnerRates` with server-resolved zones, normalized packages, server-selected currency and one server timestamp.
5. Filter options to partners whose public listing is enabled and still eligible at the same evaluation time.
6. Return a safe public partner projection and transparent customer price components.
7. Persist nothing: no booking, quote, shipment, integration session, idempotency record, payment or partner assignment.

This is a POST because it carries structured shipment facts, not because it creates a resource. It must be side-effect-free.

### 3.3 Response contract

For each eligible option, return only:
- opaque option identifier scoped to the response (not a rate/card/agreement ID);
- public partner identity and approved logo/description;
- currency;
- partner transport charge (minor-unit string);
- Logistic Hub platform connection fee (minor-unit string);
- estimated customer total (minor-unit string);
- optional transit estimate with explicit semantics;
- short coverage/estimate disclaimer;
- `expiresAt` or `assessedAt` if the response is intentionally short-lived.

Return top-level assessment status and a safe reason code/message:
- `QUOTED`
- `REQUIRES_MEASUREMENT`
- `NO_COVERAGE`
- `REQUIRES_OPERATIONAL_PRICING`
- `UNSUPPORTED_ROUTE_MODE`

Use integer minor-unit strings. No floating point.

**Transit estimate caution:** shared assessment currently takes the maximum of per-package rate estimates. That is not necessarily a whole-route ETA, a dispatch promise or an end-to-end SLA. Do not label it “delivery time” without separately defining and validating its semantics. First release may omit transit estimates.

### 3.4 Price semantics

For `END_TO_END`:
- Partner transport price = sum of matched per-package contracted transport rates.
- Logistic Hub platform fee = one active platform connection fee, applied once to the comparison.
- Estimated customer total = partner transport price + platform fee.
- Do not add partner commission as a customer fee.
- Do not add a separate hub custody/storage fee; agreed hub operational entitlement is not a separate sender storage charge.
- Do not include internal payout or settlement values.

A comparison is an indicative assessment at a timestamp, not a quote acceptance, reservation of partner capacity, dispatch authorization, payment request or guarantee that the same rate remains available later.

## 4. Booking isolation — hard requirement

The new feature must not:
- create or modify `ParcelBooking`, `ShipmentQuote`, `DeliveryLeg` or `IntegrationQuoteSession`;
- select or pin a partner for a later booking;
- persist a preferred partner;
- alter the current booking quote flow, which continues to offer the lowest eligible candidate for `END_TO_END`;
- alter quote acceptance/revalidation;
- change platform/partner pricing authority or route planner behavior;
- trigger payment, dispatch, hub assignment or settlement.

When a customer later creates a booking, booking must independently resolve route and package facts and request a fresh authoritative quote. The comparison result is not a booking input.

## 5. Security, privacy and operational controls

- Customer role authorization; no admin or partner internal projection.
- Public partner profile is explicitly published and fail-closed.
- Filter public profiles and rate eligibility using the same timestamp and consistent database snapshot/transaction.
- Bound request package count, payload size and rate-query scope; apply per-user/IP throttling.
- Avoid exposing why a specific partner failed eligibility where that would leak internal contract/rate configuration.
- Never expose raw IDs or rate snapshots.
- Return deterministic ordering by estimated total then stable public partner key.
- Use audit events for public-profile publication/unpublication and edits.
- Cache directory summaries cautiously; price comparisons should use fresh current eligibility and effective-date checks.
- If the partner is suspended, unverified, agreement expired, rate card retired/expired, or public listing disabled, it must disappear from public results immediately after transaction consistency permits.

## 6. Test plan

Unit:
- partner public listing disabled by default;
- inactive/unverified partner never appears;
- agreement/card/rate effective-date boundaries;
- exact directed corridor and currency matching;
- package category, weight and dimension boundaries;
- all packages covered by one card only;
- ambiguous match returns no option;
- no platform connection fee returns no quote;
- platform fee applied once;
- options sorted deterministically;
- only safe public fields serialized;
- no transit estimate presented as guaranteed ETA.

Integration:
- customer authorization and non-customer rejection;
- route resolution uses coordinates, not client zone hints;
- only END_TO_END route mode returns partner comparisons;
- endpoint creates no booking, quote, session, idempotency or payment rows;
- public profile disabled/suspended during assessment is excluded;
- price response contains only integer minor-unit strings;
- request limits and throttling.

Regression:
- existing customer booking quote still offers the first/lowest candidate;
- quote acceptance still reruns assessment and rejects changed partner/rates;
- integration quote still returns its existing up-to-ten option contract;
- LOCAL_DIRECT and HUB_ASSISTED pricing paths remain unchanged.

## 7. Implementation sequence

1. Approve public-profile governance: partner opt-in, admin approval, logo/content ownership and moderation.
2. Add explicit public profile schema, validators, admin publication controls and audit events.
3. Add customer-safe partner directory read endpoint and tests.
4. Add side-effect-free customer price-comparison service/controller/validator/route using the shared assessment and route planner.
5. Add API/OpenAPI contracts and tests proving booking isolation.
6. Only after the API contract and sample responses are stable, design the customer frontend.

## 8. Decisions required before implementation

- **Public listing governance:** explicit partner opt-in plus admin approval is recommended.
- **Public identity:** whether `displayName` is approved for public use or a separate `publicDisplayName` is required.
- **Logo hosting:** use an approved Cloudinary asset URL or no logo in v1; never accept arbitrary remote URLs.
- **Currency:** Nigeria/NGN only for v1 is recommended.
- **Transit estimate:** omit in v1 unless product/operations confirms that rate-card estimates are customer-facing end-to-end estimates.
- **Directory scope:** show all approved parcel partners with published coverage, but only show a price after route/package comparison; do not publish raw rate tables.

## 9. Source files audited

- `prisma/schema.prisma`: `TransportPartner`, `PartnerAgreement`, `PartnerRateCard`, `PartnerRate`, `PartnerHubServiceRateCard`, `PartnerHubServiceRate`.
- `src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js`.
- `src/modules/partner-pricing/partner-pricing.routes.js`.
- `src/modules/partner-pricing/partner-pricing.admin.routes.js`.
- `src/modules/partner-pricing/partner-pricing.admin.service.js`.
- `src/modules/partner-pricing/partner-pricing.admin.validators.js`.
- `src/modules/parcels/customer-shipment-quotes.service.js`.
- `src/modules/integrations/integration-quote.service.js`.
- `docs/sfw-04d-pricing-contract-and-workflow.md`.


## GEO-14E — canonical endpoint identity and directed corridor pricing

The original comparison request collected coordinates only. The customer-facing page now also collects canonical pickup and destination State/LGA identifiers, so the comparison contract must preserve those values instead of dropping them.

### Updated request contract

Coordinates remain mandatory for physical pickup, distance and route planning. New clients supply all four canonical IDs together:

```json
{
  "pickup": { "latitude": 6.6, "longitude": 3.3 },
  "destination": { "latitude": 7.1, "longitude": 3.3 },
  "pickupStateId": "state-lagos",
  "pickupLgaId": "lga-ikeja",
  "destinationStateId": "state-ogun",
  "destinationLgaId": "lga-abeokuta",
  "currency": "NGN",
  "packages": [{ "packageCategory": "DOCUMENT", "weightGrams": 250 }]
}
```

- The backend rejects partial canonical identity.
- Each LGA is validated against its active Nigerian State.
- Exact-LGA Parcel Delivery service-zone membership and effective availability are resolved without administrative boundary polygons.
- Optional client ServiceZone IDs are not accepted as authoritative input.
- If all four IDs are omitted, the legacy coordinate-based resolver remains available and still requires a verified administrative boundary snapshot.

### Partner rate selection

- With customer-confirmed State/LGA IDs, the comparison service passes the resolved endpoint identities to `assessEndToEndPartnerRates`. Partner rates are selected by the directed `geographicCorridorId`, with canonical endpoint serviceability checked against the resolved ServiceZones.
- Coordinate-only legacy requests omit canonical IDs from partner-rate assessment and continue using the existing origin/destination ServiceZone-pair rates. This avoids silently switching legacy clients to corridor rate cards they did not request.
- The public partner directory renders coverage from canonical GeographicCorridor endpoints when present and retains legacy ServiceZone-pair labels for older rate cards.

### GEO-14E implementation closeout

- Backend PR [#474](https://github.com/Olexxee/Logistic-Hub/pull/474) and customer frontend PR [#189](https://github.com/Olexxee/logistic-frontend/pull/189) are merged.
- Canonical State/LGA IDs are sent by the comparison UI, validated by the backend and used to resolve exact-LGA Parcel Delivery serviceability without administrative boundary polygons.
- Canonical requests use directed GeographicCorridor partner rates; coordinate-only compatibility requests retain legacy ServiceZone-pair rate matching.
- The public directory now renders both canonical corridor endpoints and legacy ServiceZone-pair coverage.
- No partner rates were created or published; no booking was created and no production comparison request was executed.

### Implementation boundary

GEO-14E is a comparison/read-path migration only. It does not create or publish partner rates, change partner agreements, create bookings, or modify production data. Existing PartnerRate support for either a canonical `geographicCorridorId` or a legacy ServiceZone pair is reused; no schema migration is required.

