# ADM-01C — Unified parcel quote lifecycle

## Objective

Establish one runtime owner for customer parcel quote lifecycle routes and ensure every supported quote source can be accepted only after its source-specific commercial and execution snapshot is revalidated.

## Source-verified findings

- `src/app.js` mounts `parcelBookingsRouter` at `/api/v1/parcel-bookings` before `partnerPricingRouter` at `/api/v1`.
- Both routers previously declared customer quote create/list/accept/reject paths. Express therefore selected the parcel router first; the corresponding customer handlers in partner-pricing were shadowed and could not act as a fallback.
- The effective `customer-shipment-quotes.service.js` supported `PLATFORM_OPERATIONAL_TARIFF`, `PLATFORM_ROUTE_RATE` and `PARTNER_RATE_CARD`, but rejected `ADMIN_OPERATIONAL_TRIP` with `UNSUPPORTED_QUOTE_SOURCE`.
- The shadowed partner-pricing acceptance implementation contained a separate Admin operational-trip path, but that implementation was not reachable through the production mount order.
- The effective quote-list service allowed only the booking sender. The shadowed partner-pricing read path allowed ADMIN and SUPPORT, but it was not reachable either.
- The Admin quote-issuance endpoint is distinct and remains at `POST /api/v1/admin/parcel-bookings/:bookingId/quotes`. The OpenAPI path `/admin/parcel-bookings/{bookingId}/quotes` was already correct and is not renamed.

## Implementation

1. Keep the parcel-bookings module as the sole owner of customer quote create/list/accept/reject routes.
2. Remove the unreachable duplicate customer quote handlers and their source-specific helper code from partner-pricing. Retain the separate Admin partner-quote issuance route and the nested Admin pricing routes.
3. Extend the unified acceptance service to recognize `ADMIN_OPERATIONAL_TRIP` and invoke `validateOperationalTripQuote` before changing quote or booking state. The validator checks the complete persisted route snapshot (including endpoint and leg coordinates), package facts, active zone availability, hub eligibility and partner agreement eligibility. Admin operational-trip quotes use this source-specific comparison rather than the generic customer quote route comparison, so missing provenance and stale execution plans return the correct source-specific conflicts. Non-Admin quote sources retain the generic exact route-snapshot comparison.
4. Preserve the operational execution snapshot when creating delivery legs. Admin operational-trip acceptance moves the booking to `AWAITING_PAYMENT`; other quote sources retain their existing status behavior.
5. Allow ADMIN and SUPPORT to read quote records for operational review. The response continues to use the customer-safe quote projection; internal execution costs, payee details and snapshots are not returned. Acceptance and rejection remain sender-only.
6. Move the customer-safe quote projection into a dependency-neutral module to avoid a circular import between the quote service and operational-trip pricing validator.
7. Persist `issuedByUserId` in the internal Admin operational quote snapshot. Acceptance fails closed for legacy operational quotes without issuer provenance. When acceptance creates a manual operational settlement, the settlement's `createdByUserId` is the Admin who authored the operational quote, not the customer who accepted it.
8. Keep OpenAPI aligned with staff read access and the Admin operational-trip acceptance source.

## Security and lifecycle invariants

- Customer ownership remains mandatory for quote creation, acceptance and rejection.
- ADMIN/SUPPORT access is read-only for this quote lifecycle.
- A quote is not accepted if its route snapshot, package facts, hub eligibility or partner agreement has changed.
- Quote acceptance, booking transition, delivery-plan creation and manual settlement creation remain in the existing transaction boundary.
- Internal driver payout and payee data remain excluded from the customer-facing quote projection.
- The change does not authorize payment execution, external transfers, payout settlement or financial activation.
- The existing lack of independent maker-checker for Admin operational quote issuance remains a separate governance gap; this phase does not claim to solve it.

## Explicitly excluded legacy issuer

The separate `POST /api/v1/admin/parcel-bookings/:bookingId/quotes` endpoint remains in the partner-pricing router. It creates a legacy manual/contracted partner quote snapshot without the route snapshot and accepted source metadata required by the unified customer acceptance service. The current Admin frontend uses the newer `/admin/parcel-bookings/:bookingId/operational-quotes` workflow; repository search did not find a current frontend caller for the legacy issuer. This PR preserves the legacy endpoint rather than silently deleting it, but does not claim that quotes it creates are customer-acceptable. Before that endpoint is reused, it must either be normalized to the unified quote contract or explicitly deprecated with frontend/API documentation updates.

## Verification

Run on Node 22:

```powershell
node --test test/customer-shipment-quotes.service.test.js test/operational-trip-pricing.service.test.js test/delivery-plan.test.js test/parcel-quote-route-ownership.test.js
npm test
npm run api:validate
npm run db:validate
```

The focused mounted-router test mounts the two routers in the same order as `src/app.js` and verifies sender, ADMIN and SUPPORT quote reads, privacy projection and staff denial for acceptance.

## Scope

No schema migration or database change. No payment, payout transfer, settlement approval, production environment or deployment change.
