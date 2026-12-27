# Parcel PostgreSQL integration regression

## Purpose

The customer frontend now has browser tests with mocked API responses. Those tests validate browser behavior and request payloads, but they do not prove that the backend's Prisma repository queries, Express routes, ownership filters or response serialization work against PostgreSQL.

This integration test adds that missing layer for the Parcel read/recovery boundary. Its first run exposed a production query defect: the tracking repository filtered the required `HubIntakeRecord.receivedAt` timestamp with `not: null`, which Prisma rejects because the column is non-nullable. The query now filters on `status: RECEIVED` only; the database schema already guarantees `receivedAt` exists.

## Test environment

The `Backend regression suite` GitHub Actions workflow provisions an ephemeral PostgreSQL 17 service for each run, applies the repository's Prisma migrations, and sets:

- `DATABASE_URL` to the isolated CI database.
- `RUN_POSTGRES_INTEGRATION=1` to enable the database-backed test.

The test is skipped in ordinary local `npm test` runs unless that opt-in variable is explicitly set. It never reads Render, Neon production or staging credentials.

## Coverage

`test/parcel-bookings.postgres.integration.test.js` creates isolated sender accounts, service zones and a draft booking, then exercises the real Express Parcel router and Prisma repository against PostgreSQL. `test/parcel-booking-create.postgres.integration.test.js` exercises assessment, draft creation, quote listing and acceptance using active cross-State/LGA serviceability fixtures and real partner commercial records. `test/parcel-canonical-driver-dispatch.postgres.integration.test.js` exercises a canonical local-direct platform quote through driver matching and fixed-payout acceptance with a real synthetic driver, vehicle, capability, location and coverage setup. The same test then drives the real custody service through driver-to-hub receipt and hub-to-next-driver release across two delivery legs, including package-level custody opening and closing events. It creates an exact directed LGA corridor, an origin-zone Parcel Delivery connection-fee rule, an active verified partner, an active agreement and rate card, and a corridor-scoped package rate. The production partner-pricing assessor, geographic-corridor resolver, route resolver, canonical service-zone resolver, Express handlers, Prisma transactions and delivery-plan persistence all run without injected pricing behavior.

It verifies:

- The owning sender can recover a draft by its idempotency key.
- Recovery responses are marked `Cache-Control: no-store`.
- Idempotency metadata is not serialized into the customer response.
- The owning sender can read the booking's tracking resource.
- A different sender cannot recover the booking by idempotency key.
- A different sender cannot read the booking's tracking resource.
- A different sender cannot read the booking resource.
- Invalid idempotency keys are rejected by the real route validator.
- Address assessment resolves only the exact active LGA service-zone membership, even when the State contains another uncovered LGA.
- Draft creation persists canonical endpoint identities, selected service zones and package data.
- Replaying the same idempotency key and payload returns the original booking; changing the payload with that key returns `IDEMPOTENCY_CONFLICT` and does not create a second booking.
- Quote creation uses the real directed-corridor resolver and active partner rate card to persist a customer-safe offered option, package-rate snapshot, connection fee and assessment group; listing returns that option as the current assessment.
- Quote acceptance rejects a stale partner corridor policy version without consuming the offer; after the fixture restores the issued version, acceptance revalidates canonical State/LGA service-zone identities and the real partner rate, transitions the booking to `AWAITING_PARTNER_ASSIGNMENT`, pins the customer payable and pricing snapshot, creates the expected interstate delivery leg, and records one acceptance event.
- Canonical platform route pricing can use corridor-level availability without a legacy zone-pair availability row; the accepted quote creates a local-pickup leg with a fixed driver payout.
- Driver matching rejects a corridor whose policy version changed after quote acceptance, then creates one offer after the pinned policy is restored. A repeated matching request replays the existing offer rather than duplicating it.
- Platform quote acceptance stores the customer transport fare separately from the fixed driver payout: customer transport charge `10,000`, platform charge `500`, customer payable `10,500`, and driver payout `9,500` in the synthetic fixture. This preserves the database amount invariant and the dispatch payout snapshot.
- Driver reservation performs a non-empty timestamp write under the eligibility predicate so PostgreSQL returns the matched row count and the transaction holds the profile row lock while creating the assignment.
- Driver offer listing and fixed-payout acceptance use the real routes and Prisma transactions. Dispatch revalidates the canonical corridor, endpoint LGA service memberships and corridor availability at both matching and acceptance.
- Fixed-payout acceptance is idempotent and creates one driver assignment in `AWAITING_PAYMENT`; the booking payment status remains `INITIALIZED`, and no payment is initiated.
- After the synthetic booking is moved to a paid, driver-arrived fixture state, driver-to-hub custody confirmation completes the first assignment and leg, creates hub intake and package attribution, and activates the next planned leg.
- Hub-to-next-driver custody confirmation releases the intake, advances the second driver's assignment to `PICKUP_CONFIRMED`, and closes the exact package custody interval opened at the previous hub receipt. The closing event references its opening event.

The test injects a deterministic test authentication middleware into the router. It does not exercise password login, refresh-cookie rotation, email delivery or live external providers.

## Safety boundaries

- PostgreSQL is an ephemeral GitHub Actions service container.
- Test users use unique `example.invalid` identities and generated fixture codes.
- Booking, quote, driver, vehicle, assignment, offer, custody handover, hub intake, package attribution, package custody event, hub, operator, route, corridor, endpoint, zone, State and LGA rows are cleaned in `finally`. The shared Nigeria country row is retained for parallel tests; the entire database is discarded with the CI job.
- No production or staging database is used.
- The booking POST creates only synthetic rows in the ephemeral CI database; no live customer booking is created.
- No payment attempt, charge, live partner contact or external driver dispatch is performed. Quote acceptance, driver offers and assignment reservation use synthetic records in the ephemeral database only. The synthetic sender has no verified email, so no email is enqueued or delivered.

## Remaining acceptance gates

This is a focused real-database integration test, not full end-to-end system certification. Further integration coverage should add the payment/settlement boundary after explicit payment approval and authenticated HTTP coverage for the custody routes. The multi-leg custody test invokes the production custody service directly against PostgreSQL; it does not certify the HTTP authentication middleware or every partner settlement policy. The synthetic partner, agreement, rate card, connection-fee rule, corridor, driver and vehicle validate the real selection and dispatch logic, but do not certify the completeness or correctness of live production commercial configuration. Those tests must remain isolated to the ephemeral database.
