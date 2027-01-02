# Recipient hub collection — Phase 1 implementation

**Architecture baseline:** National Logistics Network Blueprint v1.0  
**Implementation phase:** Phase 1 — booking, route and quote foundation  
**Status:** Merged and deployed backend foundation; not a customer-launch approval  
**Date:** 2027-01-02

## Scope

This phase adds a recipient-side handoff selection to the parcel booking contract and carries that choice through hub eligibility, route resolution, quote assessment, quote snapshots and persisted delivery-leg planning.

It deliberately does **not** implement accountless recipient verification or parcel release. Quote acceptance is therefore fail-closed with `RECIPIENT_COLLECTION_RELEASE_NOT_READY`. The customer application must not expose recipient collection until Phase 2 supplies the release authorization workflow and authenticated operational UI.

No production migration, production tariff, production availability record, hub activation or provider configuration is part of this change. The existing `ParcelBooking.recipientHandoffMode` and `recipientHubPointId` fields are reused; no new enum or database migration is required.

## Public booking contract

The create and draft-update request accepts:

- `recipientHandoffMode`: `DOORSTEP_DELIVERY` (default) or `HUB_COLLECTION`.
- `recipientHubPointId`: required exactly when mode is `HUB_COLLECTION`; forbidden for `DOORSTEP_DELIVERY`.

The backend persists and returns both fields. The backend validates the selected recipient hub in the same transaction as booking creation/update using the existing hub eligibility helper. Collection eligibility requires the selected destination hub to be active, publicly discoverable for Parcel Delivery, configured for collection, serviceable for the destination zone and compatible with every package category. Route planning separately rechecks active service-zone availability, operator verification, accepted categories and configured parcel capacity.

Capacity is **not reserved** by this phase. The existing configured `maxParcels` check is an eligibility threshold, not a live occupancy/reservation system.

## Route topology

The selected destination hub is immutable for the quote. There is no automatic substitution.

| Sender handoff | Geography | Delivery legs | Route mode |
|---|---|---|---|
| Address pickup | Same State, same LGA | `LOCAL_PICKUP` ending at selected recipient hub | `HUB_COLLECTION_DIRECT` |
| Address pickup | Same State, different LGAs | `LOCAL_PICKUP` to eligible origin hub, then `HUB_TRANSFER` to selected recipient hub | `HUB_COLLECTION_DIRECT` |
| Address pickup | Cross-State | `LOCAL_PICKUP` to eligible origin hub, then `INTERSTATE_TRANSPORT` to selected recipient hub | `HUB_COLLECTION_HUB_ASSISTED` |
| Sender hub drop-off | Same State | `HUB_TRANSFER` between selected sender and recipient hubs | `HUB_COLLECTION_DIRECT` |
| Sender hub drop-off | Cross-State | `INTERSTATE_TRANSPORT` between selected sender and recipient hubs | `HUB_COLLECTION_HUB_ASSISTED` |

A recipient-collection route ends at the selected recipient hub. It does not fabricate a `FINAL_MILE` leg.

Same-State hub-to-hub movement reuses the existing `HUB_TRANSFER` delivery-leg type. This is used for sender-hub to recipient-hub collection, and for address pickup across different LGAs after a local pickup to an origin hub. Its commercial locator is a directed `HUB_PAIR` tariff with `legType=HUB_TRANSFER`; the Admin tariff service rejects HUB_TRANSFER pairs spanning different States. Cross-State movement uses a directed `HUB_PAIR` tariff with `legType=INTERSTATE_TRANSPORT`. Address pickup uses the appropriate `LOCAL_ZONE` or canonical `LOCAL_LGA` `LOCAL_PICKUP` tariff. Each leg must have its own exact-scope availability and active tariff.

## Quote integrity

- Quote route snapshots pin both handoff modes and selected hub IDs.
- The route planner re-resolves the selected hub and exact physical leg topology during quote assessment and acceptance.
- Acceptance rejects a changed route snapshot or a hub that is no longer active/eligible.
- Recipient collection uses platform operational tariffs only; partner/manual quote sources cannot bypass the route-specific tariff authority.
- The acceptance gate remains closed until accountless recipient authorization and release are implemented.

## Execution boundary

The resulting leg types use existing executor paths: local pickup remains driver-executable; interstate transport and HAT-reviewed hub transfer use partner execution. Destination hub intake/custody remains distinct from recipient authorization and physical release.

This phase does not authorize a hub operator to release a parcel to an accountless recipient. The existing authenticated recipient custody path is not weakened or removed.

## Phase 2 prerequisites

Before opening customer selection or removing the acceptance gate:

1. Approve the accountless recipient threat model, recovery and retention policy.
2. Implement booking-scoped recipient identity, including the explicit self-recipient case and an immutable recipient email snapshot. See [Recipient identity and email-first collection authorization — Phase 2 v1.1](recipient-identity-email-first-phase-2-v1.1.md). **Implemented in backend PR #505.**
3. Persist booking/leg/selected-hub-scoped challenges with HMAC-only secrets, policy-snapshotted expiry/attempt limits and immutable sequence history. **Persistence and cryptographic/email delivery primitives were merged in PR #506. Issue/resend and verification endpoints enforce the approved five-minute / five-attempt / 60-second / three-per-recipient-per-hour policy plus configurable booking, hub and keyed-IP ceilings. PR #510 adds a separate atomic HUB-to-RECIPIENT physical release operation, exact intake binding, package-level custody closure, intake release and booking completion. The backend release is deployed, but operator UI, provider delivery verification and end-to-end operational tests remain outstanding; the customer release gate stays enforced.**
4. Deliver the authorization code by email through the existing Resend adapter and encrypted outbox. **The accountless encrypted-outbox adapter and provider-acceptance status tracking were merged in PR #506; versioned issue/resend delivery is implemented in the current Phase 2 slice.** SMS remains an optional future adapter, not a Phase 2 prerequisite.
5. Require an authorized operator scoped to the destination hub.
6. Atomically consume authorization and record custody release; concurrent/replayed requests must not release twice.
7. Keep the parcel in hub custody on email enqueue/delivery failure, timeout, expiry, contact mismatch or failed verification.
8. Implement controlled recipient-contact recovery, challenge revocation, operator/customer UI, delivery evidence, security tests, audit coverage and authenticated acceptance tests.

## Validation required before merge/deployment

- Backend regression and PostgreSQL integration.
- Prisma schema and migration validation (no new migration expected).
- OpenAPI and mounted-route validation.
- Booking create/update persistence and exact handoff-pair validation.
- Four route-topology tests, including no-final-mile assertions.
- Operational tariff validation for both `HUB_TRANSFER` and `INTERSTATE_TRANSPORT`.
- Quote snapshot and acceptance-gate tests.
- Dispatch/custody integration tests proving handoff to the selected destination hub.
- Cross-repository TypeScript/build checks for the Admin tariff locator.
- Verify the exact deployed commit; do not treat a merged PR as production acceptance.
