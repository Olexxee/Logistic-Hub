# Recipient Hub Collection — Atomic Physical Release (Phase 2)

**Status:** merged and deployed in backend commit d46f7e7 (Render Live, 2027-01-02)  
**Architecture baseline:** National Logistics Network Blueprint v1.0 and Recipient Identity / Email-First Authorization v1.1  
**Scope:** backend custody release only; no customer-facing collection UI or acceptance-gate removal.

## 1. Purpose

A valid email code proves control of the booking-scoped recipient mailbox at verification time. It does not prove physical receipt. This slice adds the separate hub-operator operation that records the actual handover and completes the shipment.

The release operation must not create a fake recipient user or Notification record, weaken the existing authenticated-recipient path, or treat email-provider acceptance as authorization.

## 2. Endpoint

POST /api/v1/hub-operations/recipient-authorizations/:challengeId/release

Request:
- recipientPresent: true — explicit hub-operator attestation that the recipient is physically present.
- conditionAtRelease and conditionAtReceipt — required condition records.
- evidence — optional, bounded evidence references.

The request does not accept an email address, code, recipient account ID, booking ID, intake ID, hub ID or delivery-leg ID. Those are resolved from the locked challenge and its immutable booking scope. The challenge is bound to the exact intake record by a composite foreign key covering intake, booking, delivery leg and hub; verification and release never select a substitute intake by “latest” timestamp.

Only an active, email-verified operator with an active membership at the selected collection hub may release.

## 3. Preconditions

The service revalidates all of the following inside the release transaction:

1. Challenge action is RECIPIENT_HUB_COLLECTION, status is VERIFIED, email delivery was accepted, it is unexpired and not consumed.
2. Challenge booking, exact intake record, final delivery leg, destination hub and recipient-contact HMAC still match the current booking snapshot.
3. The selected hub is active and supports collection; the operator is active, email-verified and a member of that hub.
4. Booking payment succeeded; booking is IN_TRANSIT; recipient handoff is HUB_COLLECTION; selected recipient hub matches.
5. The selected leg is the final leg, completed at that hub; the hub intake is still RECEIVED.
6. Every booking package has exactly one accepted intake attribution and one open package-level custody interval.
7. No blocking operational case, unresolved recovery, invalid disposition or custody mismatch exists.

A failed precondition prevents release. Contact/custody changes revoke the challenge; a blocking operational case leaves the challenge verified but blocks release until the case is resolved.

## 4. Atomic transaction

The operation uses the existing serializable transaction and lock order: booking → delivery leg → intake → hub → challenge.

Within the same transaction it:

1. Creates a confirmed CustodyHandover from the selected HUB to RECIPIENT.
2. Links the challenge to that unique handover using custodyHandoverId.
3. Creates one CLOSED HubCustodyPackageEvent for every accepted package, linked to its exact opening event and the new handover.
4. Runs the existing custody-closing partner earning assessment.
5. Marks any approved intake disposition released and the hub intake RELEASED.
6. Changes the booking from IN_TRANSIT to COMPLETED and writes RECIPIENT_HUB_COLLECTION_CONFIRMED.
7. Changes the challenge from VERIFIED to CONSUMED and records consumedAt.

Any error rolls back the entire transaction. The unique challenge-to-handover relation and challenge row lock prevent a second physical release.

## 5. Idempotency and identity

- A retry after successful release returns the already-confirmed handover; it does not create another handover, package closing event, booking event or custody assessment.
- Self-recipient handovers reference the sender's existing account ID.
- Different/accountless recipients use a stable HMAC-derived internal party reference. No email or raw recipient contact is copied into the handover response or audit metadata.
- The release response returns only the handover summary, booking status, custody-release result and replay flag.
- The challenge HMAC is never exposed.

## 6. Explicit non-goals and release gate

This slice does not add customer collection UI, hub operator UI, email provider webhooks, recipient contact recovery, SMS, KYC or payment/refund behavior.

RECIPIENT_COLLECTION_RELEASE_NOT_READY remains enforced until the operator workflow and full end-to-end acceptance tests prove: issue → email delivery → verify → physically hand over → package custody close → booking completion. Do not expose the customer collection option before that gate is deliberately removed in a separately reviewed release.

## 7. Production rollout status

- Production migrations `20270102200000_recipient_authorization_custody_handover` and `20270102210000_recipient_authorization_intake_scope` were applied before deployment. Both checksums, nullable columns, validated foreign keys, unique constraint and indexes were verified against the production migration ledger.
- Render is Live on backend commit `d46f7e7`; startup and PostgreSQL connection checks succeeded.
- The recipient authorization HMAC secret is configured in Render. No recipient authorization email has been sent; actual Resend delivery/domain deliverability is not yet verified.
- No operator UI or customer collection UI is deployed. The quote-acceptance release gate remains enforced.

## 8. Validation requirements

- Unit tests: successful release, replay, unverified/expired challenge, changed contact, changed custody, invalid booking state, missing physical-presence attestation and no duplicate side effects.
- PostgreSQL integration: FK/unique handover link, serializable concurrency, all-package closing events, rollback on partial failure and idempotent replay.
- OpenAPI, Prisma migration, topology and backend regression CI.
- Production migration and deployment verification before any operator/customer workflow is enabled.
