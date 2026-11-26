# Customer parcel tracking read API

**Status:** Implemented on `feat/customer-parcel-tracking-read-api`; pending review and automated tests.

## Endpoint

`GET /api/v1/parcel-bookings/:bookingId/tracking`

Authentication: required.

Authorization: sender-owned parcel bookings only. A booking that does not exist or is not owned by the authenticated sender returns the same not-found response. The tracking endpoint is a customer read model, not an admin or partner operations endpoint.

## Response

Standard envelope: `{ success: true, data }`.

- `booking`: booking ID, public reference, booking status, payment status and timestamps.
- `route.mode`: read from the persisted accepted quote route snapshot. Only `LOCAL_DIRECT`, `END_TO_END` and `HUB_ASSISTED` are accepted. Missing/unknown route mode is `null`; it is never inferred from the number of legs.
- `route.executionReadiness`: for hub-assisted plans, the persisted `pricingSnapshot.executionReadiness.status` is projected through a small allowlist (for example `NOT_ASSESSED`). Other route modes report `NOT_REPORTED`; a draft with no accepted route reports `UNKNOWN`. The internal readiness reason is never exposed.
- `route.operationalPlanStatus`: for a persisted `HUB_ASSISTED` quote whose pricing source is `PLATFORM_OPERATIONAL_TARIFF`, report `PRICED_AWAITING_EXECUTION_REVIEW`. This is distinct from execution readiness and does not mean a hub has accepted custody or confirmed capacity.
- `legs`: ordered by sequence, with zone/hub labels, leg timestamps, latest driver assignment status and latest partner assignment status/public display name.
- `events`: a capped (100) booking status timeline built from whitelisted status transitions. Internal event metadata and raw event names are not returned.
- `custodyEvents`: confirmed custody handovers and received hub intake records only, sorted chronologically. Rejection reasons, evidence, verification hashes and actor identities are not returned.

## Security and projection rules

- Query scopes the booking by both booking ID and authenticated sender ID.
- Do not add a fallback to admin/support visibility to this customer endpoint.
- No partner commercial amount, agreement, rate card, partner internal metadata, driver identity/contact, internal notes, operational case detail, custody evidence or verification material is exposed.
- Unknown route modes and unknown booking statuses do not become guessed progress.
- Only confirmed custody handovers and received intake records appear as physical custody facts.
- The endpoint is read-only. It does not request matching, accept offers, assign partners, change custody, mutate a quote or initialize payment.

## Known limitations

- Booking status history is limited to the latest 100 persisted booking events and only statuses in the customer message allowlist are projected.
- Delivery-leg events do not yet have a separate event ledger; the response currently exposes current leg status and lifecycle timestamps, not a complete per-leg status history.
- Hub intake records and confirmed handovers are distinct source records and may describe adjacent steps in one operational handoff. The frontend should render them as custody facts with timestamps, not collapse them into one inferred event.
- Partner assignment display name is included only as the partner's public display name; no partner selection or customer mutation is exposed.
- Execution readiness is not a dispatch guarantee, capacity reservation, ETA or pickup promise.

## Verification required

Run the backend test suite and specifically:
- `node --test test/parcel-booking-customer-tracking.test.js`
- Existing parcel booking route, serializer, delivery-leg and custody tests.
- Route-level authentication and ownership checks against a test database.
- Prisma query validation against the generated client.

No test execution is claimed from the GitHub-only edit session.
