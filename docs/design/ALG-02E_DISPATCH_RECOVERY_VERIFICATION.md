# ALG-02E — Dispatch, offer expiry and tracking ownership verification

**Status:** Backend regression suite and Prisma/OpenAPI/PostgreSQL validation passed; authenticated browser E2E pending  
**Date:** 2026-12-25  
**Repository:** `Olexxee/Logistic-Hub`  
**Scope:** Verify customer matching authorization/replay, driver-offer expiry and sender ownership of booking/leg/tracking reads.

## 1. Customer matching authorization

The delivery-leg matching service checks the booking sender before dispatch evaluation. For customer platform-route matching it additionally requires:

- `PLATFORM_ROUTE_RATE` pricing metadata with a positive fixed payout;
- the accepted pricing snapshot's source, quote ID and payout to match the leg metadata;
- a sender-owned, non-integration booking in `AWAITING_PARTNER_ASSIGNMENT`;
- payment status `INITIALIZED` or `FAILED`;
- a local-driver-eligible leg in `READY_FOR_ASSIGNMENT`;
- currently enabled platform route availability;
- active origin and destination service zones.

The backend remains authoritative. Frontend actionability is a presentation guard only.

## 2. Matching replay and active-offer expiry

The backend locks the delivery leg and checks existing active offers before driver discovery. Active offers are `OFFERED` records whose `expiresAt` is later than the server clock.

- If active offers exist, the service returns `replay: true` and the existing offer count.
- It does not discover drivers, create offers or record another matching-request event.
- The repository query explicitly filters `status: OFFERED` and `expiresAt > now`.
- Once all offers expire, a new matching round may be requested.
- The customer offer-list query is scoped to both booking ID and delivery-leg ID.

The frontend also checks the offer list before enabling a new matching request. Backend replay protection prevents duplicate offer creation if a client retries or its local state is stale.

## 3. Driver-offer and quote expiry

- Customer fare acceptance rejects an offer when its status is not `OFFERED`, it does not belong to the selected leg, its proposed fare is missing, or `expiresAt <= server now`. The error is `OFFER_NO_LONGER_AVAILABLE`.
- Customer quote acceptance rejects a non-offered or expired quote with `QUOTE_NOT_ACTIVE`; an expired `OFFERED` quote is transitioned to `EXPIRED`.
- Driver fare proposal and acceptance replay paths retain their idempotency checks.

## 4. Booking, delivery-leg and tracking ownership

- `GET /parcel-bookings/:bookingId` checks the booking sender before serializing the customer resource.
- `GET /parcel-bookings/:bookingId/delivery-legs` checks sender ownership before querying legs.
- `GET /parcel-bookings/:bookingId/tracking` queries with both booking ID and sender ID. A non-owner lookup returns no tracking resource and the controller responds as not found.
- The tracking repository selects only booking status/reference, route snapshot, ordered legs, status events, assignment summaries and confirmed custody records. It does not select pickup/destination addresses, recipient phone or raw coordinates.
- `GET /parcel-bookings/:bookingId/delivery-legs/:legId/offers` checks booking ownership before returning driver summaries; its repository query scopes the leg through the booking relation.

## 5. Regression coverage added

- Customer matching returns replay for active offers without driver discovery, offer creation or duplicate event recording.
- A different customer cannot request matching for another sender's leg.
- A different customer cannot list driver offers for another sender's booking.
- Active-offer repository query excludes expired offers.
- Customer-offer repository query scopes both booking and leg.
- Expired driver offers cannot be accepted.
- Expired customer quotes cannot be accepted and are marked expired.
- Tracking repository query is sender-scoped and excludes raw address/recipient/coordinate fields.
- Non-owners cannot read booking details or delivery legs; leg queries are not executed after the ownership check.

## 6. Acceptance criteria

- [x] Verify customer sender authorization on matching.
- [x] Verify active-offer replay does not create duplicate offers.
- [x] Verify active-offer repository expiry filter.
- [x] Verify customer offer-list booking/leg scope and sender ownership.
- [x] Verify expired driver offer acceptance is rejected.
- [x] Verify expired customer quote acceptance is rejected and status becomes `EXPIRED`.
- [x] Verify tracking read is scoped by booking and sender.
- [x] Verify booking and delivery-leg reads reject non-owners.
- [x] Pass backend test suite and CI.
- [ ] Complete authenticated browser E2E against a non-production test booking.

## 7. Files changed

- `test/delivery-leg-dispatch.test.js`
- `test/customer-shipment-quotes.service.test.js`
- `test/parcel-booking-read-ownership.test.js`
- `docs/design/ALG-02E_DISPATCH_RECOVERY_VERIFICATION.md`
