# Platform-operated route pricing

## Separate operational and financial decisions

- Zone availability confirms that each endpoint zone offers parcel delivery.
- Route availability is an explicit Admin approval for one directed origin-to-destination corridor. It is not inferred from two enabled zones.
- Customer transport charge and platform charge define the customer tariff.
- Driver payout is stored independently and is never calculated by subtracting a margin from the customer charge or copied from it.
- Driver eligibility, dispatch capacity and operational readiness remain separate controls. A published tariff is not dispatch authorization.

## Completion and payout review

A driver who becomes ineligible after taking custody must still be able to complete the delivery through the recipient-verification flow; the parcel must not be stranded. The completion transaction records the in-custody eligibility exception and sets `payoutReviewRequired` on that assignment. It must not create the automatic PENDING driver payout. Operations review is required before any manual payout decision. The current API does not expose a dedicated payout-review release action; do not treat this flag as an automatically clearable hold.

This exception does not waive existing safety holds, and it does not authorize settlement or a bank transfer.

## Deferred regression tracking

The 18 failures recorded from the earlier 20 November 2026 local run are retained in [the deferred local test defect register](./deferred-local-test-defects.md) as historical traceability. A subsequent user-reported test run had no failures. The earlier register should not be treated as the current test status; exact per-defect closure evidence can be reconciled at the next milestone.

## Parcel category policy

New platform route tariffs accept only the canonical package categories: `documents`, `clothing`, `electronics`, and `other`. Category matching is exact and case-sensitive after trimming surrounding whitespace. `food`, `fragile`, legacy labels such as `STANDARD`, and arbitrary strings are not accepted for new tariffs. `fragile` is a handling attribute, not a contents category. Existing historical tariff snapshots remain readable; this validation does not rewrite stored data or introduce a Prisma enum migration.

## Rate lifecycle

Create a DRAFT rate with route, package category, weight band, optional dimension ceilings, currency, customer transport charge, platform charge, driver payout and effective dates. Enable route availability independently. Publishing requires an enabled route and both endpoint zones to remain active and parcel-serviceable. Active rates are immutable; changes require a new version. Overlapping active weight/effective ranges for the same directed route, package category and currency are rejected. Create, publish, retire and route-availability mutations require a reason and write actor-attributed operational audit events.

The publish/retire service lifecycle has dedicated regression coverage in `platform-route-pricing-lifecycle.test.js`: successful publication and retirement, inactive/unsupplied endpoints, disabled or out-of-window availability, invalid weight bands, overlap rejection, and audit attribution. Run this test alongside the availability and tariff-assessment tests before treating the lifecycle as verified.

## Admin API

All endpoints require authenticated ADMIN access.

- GET /api/v1/admin/platform-route-pricing/rates (optional originServiceZoneId, destinationServiceZoneId, status filters)
- PATCH /api/v1/admin/platform-route-pricing/rates/:rateId (update an existing DRAFT tariff; ACTIVE and RETIRED records are immutable)
- POST /api/v1/admin/platform-route-pricing/availability
- POST /api/v1/admin/platform-route-pricing/rates
- POST /api/v1/admin/platform-route-pricing/rates/:rateId/publish
- POST /api/v1/admin/platform-route-pricing/rates/:rateId/retire

Money is represented as integer minor-unit strings (kobo for NGN), never floating point. Availability body requires route IDs, isEnabled and reason. Rate body requires route IDs, parcelCategory, customerTransportChargeMinor, platformChargeMinor, driverPayoutMinor, optional package limits/effective dates and reason.

## Quote integration

- LOCAL_DIRECT integration quotes now require explicit directed route availability and exactly one active matching platform tariff per package. No default price or partner-rate fallback is used.
- The quote snapshots every tariff ID/version and its customer transport charge, platform charge and driver payout. The customer response excludes driver payout.
- Shipment creation revalidates the directed availability, active tariff versions, package constraints and all totals. The accepted payout is copied into the internal booking pricing snapshot and legacy driver-fare amount; it is not recalculated from the customer charge.
- A LOCAL_DIRECT shipment receives one LOCAL_PICKUP delivery leg. END_TO_END contracted partner pricing is assessed by the shared service documented in [SFW-04D](sfw-04d-pricing-contract-and-workflow.md); it is a separate pricing engine.
- HUB_ASSISTED remains unavailable until its actual pickup, transport, hub-handling and final-mile legs each have complete pricing.
- **Dispatch boundary:** fixed-payout driver acceptance is implemented for sender-owned `LOCAL_DIRECT` bookings and integration-authorized `LOCAL_DIRECT` shipments. Sender-owned bookings can request matching and reserve a selected driver while customer payment remains pending; integration shipments require successful payment plus explicit integration dispatch authorization before Admin matching. The accepted amount remains the tariff's immutable driver payout. This does not enable HAT executor automation or partner-driver acceptance, and it does not execute bank transfers or settlement. A platform-priced quote is not proof of driver capacity or permission to dispatch. Do not activate a corridor for customer booking until the applicable operational driver capacity and payout-operations workflow are verified.

## Osun rollout

No availability or rates are seeded by this migration. Osun remains non-bookable until Admin approves each directed corridor, publishes actual commercial rates, and operations confirms driver capacity. Do not infer all-to-all availability from the 30 LGA boundaries.

## Deployment

Apply the migration through the reviewed deployment pipeline and regenerate Prisma Client. This change does not alter Render environment variables or production serviceability/pricing records.


## Fixed-payout local driver execution

Platform-operated `LOCAL_DIRECT` shipments now use the accepted tariff's immutable `driverPayoutMinor` as the fixed driver offer amount. Admin dispatch is available only after the integration client has confirmed payment, frozen the required packing evidence, and explicitly authorized dispatch. The admin dispatch endpoint is:

- `POST /api/v1/admin/delivery-legs/:legId/request-matching`

It is restricted to platform-priced `LOCAL_PICKUP` legs whose booking has an integration client, `paymentStatus=SUCCEEDED`, and `integrationDispatchAuthorizedAt`. It does not make partner-executed or ordinary customer bookings eligible for this fixed-payout flow.

Eligible drivers see the fixed payout on their offer and accept it with a selected eligible vehicle:

- `POST /api/v1/driver/delivery-leg-offers/:offerId/accept-fixed-payout`
- Required body: `vehicleId`
- Required header: `Idempotency-Key`

The fixed payout is not negotiable, is not derived from the customer charge, and is not included in customer-facing quote/offer responses. The driver acceptance transaction rechecks driver KYC/capability/documents, vehicle eligibility, live availability/location, zone coverage, route availability, shipment payment/release state, and the offer's payout snapshot. It reserves the driver, withdraws competing offers, creates an `ACCEPTED` assignment with `agreedFareMinor` equal to the fixed payout, and advances the leg and booking to assigned states.

Delivery verification uses the existing assignment completion path. On successful final delivery verification, the existing idempotent `DriverPayout` creation records the assignment's `agreedFareMinor` under `completion-<assignmentId>`. This creates a pending payout record; it does not itself initiate a bank transfer or mark the payout paid. Existing payout operations and reconciliation remain separate.

A published route tariff and an authorized shipment still do not guarantee capacity. Matching fails closed when no eligible driver is available. Production route activation remains blocked until operational driver coverage, pickup capacity, and the payout operations workflow are validated.


## Draft tariff editing contract

The Admin API supports `PATCH /api/v1/admin/platform-route-pricing/rates/:rateId` for complete updates to an existing DRAFT tariff. The request uses the same commercial fields and mandatory audit reason as draft creation. The service revalidates both saved endpoint boundaries inside a bounded Serializable transaction, preserves the version for ordinary commercial edits, advances the version if route/service/category/currency identity changes, and writes an actor-attributed audit event. Optional dimensions, transit estimate and effective end date accept explicit `null` to clear them. ACTIVE and RETIRED tariffs are immutable; changes after publication require a new tariff record/version. Frontend availability of the PATCH route is not proof that the deployed backend has received the corresponding release.
