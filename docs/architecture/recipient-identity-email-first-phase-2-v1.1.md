# Recipient identity and email-first collection authorization — Phase 2 architecture

**Version:** 1.1  
**Status:** Architecture decision for implementation  
**Date:** 2 January 2027  
**Depends on:** National Logistics Network Blueprint v1.0 and Recipient Hub Collection Phase 1  
**Scope:** Accountless recipient identity, self-recipient shipments, email-first authorization and provider-independent delivery foundations.

## 1. Decisions

1. Recipient is a shipment role, not a platform account.
2. A sender may also be the recipient. This is a normal supported case, not an exception.
3. **recipientIsSender** is an explicit booking assertion. Do not infer it by comparing names, phone numbers or email addresses.
4. For self-recipient bookings, the authorization email is snapshotted from the sender's verified account email. The client must not choose a different recipient email in this mode.
5. For a different recipient, the sender supplies the recipient's email address for hub-collection authorization. The recipient need not create a Logistic Hub account. Successful challenge verification demonstrates control of that mailbox at that time; it is not legal identity/KYC verification.
6. The booking stores the recipient email snapshot and the **recipientIsSender** decision. The selected contact is frozen when the quote is accepted / booking leaves the editable draft lifecycle.
7. Email is the initial production delivery channel, reusing the existing Resend adapter and encrypted outbox. SMS is a future optional adapter, not a prerequisite for Phase 2.
8. Authorization/challenge logic is provider-independent. A provider's “accepted” or “sent” response is not proof of delivery, mailbox access or authorization.
9. Recipient hub collection remains unavailable to customers until the operator UI, provider delivery verification and end-to-end operational release workflow pass the release gates. Backend issue/resend, code verification and atomic physical release endpoints are implemented and deployed.

## 2. Current source baseline

The current **ParcelBooking** model stores **recipientName**, **recipientPhone**, **recipientHandoffMode** and **recipientHubPointId**; it has no recipient email or self-recipient field. Public create/update schemas accept recipient name and phone but no email or self-recipient assertion.

The backend already has a Resend email adapter, encrypted **OutboxJob** persistence, an embedded outbox worker, retry/lease handling and user-notification email status. However, **NotificationService.createAndDeliver()** currently resolves the destination from a verified platform user's email and requires a **userId**. It is not an accountless-recipient delivery API and must not be overloaded by creating fake users or exposing recipient codes through user notifications.

The current transactional email source is **src/shared/email/resend-email.service.js**; queueing is in **src/shared/jobs/outbox.service.js**; the worker is **src/shared/jobs/outbox-worker.service.js**; startup is in **src/server.js**. Source presence does not prove live production credentials, sending quota, verified sender domain, deliverability or webhook configuration. Those remain deployment checks.

## 3. Booking contact contract

Add a first-class boolean **recipientIsSender** and a booking-scoped **recipientEmail** snapshot.

### Self-recipient (recipientIsSender = true)
- Resolve the email from the authenticated sender's account on the server.
- Require an active sender account with a verified email.
- Ignore/reject any client-supplied **recipientEmail**; never allow it to override the verified account email.
- Persist the resolved address as the booking snapshot so later account email changes do not silently redirect an accepted parcel's collection challenge.
- Recipient name and phone remain explicit booking contact snapshots. Do not infer equality or identity from text fields.

### Different recipient (recipientIsSender = false)
- For **HUB_COLLECTION**, require a syntactically valid recipient email supplied by the sender.
- Keep the recipient accountless; do not create a platform user/contact login as a side effect.
- For **DOORSTEP_DELIVERY**, recipient email remains optional unless a separate notification use case requires it.
- The system cannot prove that the sender entered the intended person's mailbox. It can only send the authorization challenge to the designated address and verify control at collection time. Do not label this as identity verification.

### Mutation and compatibility
- Preserve existing API behavior for existing doorstep bookings.
- Legacy records with no recipient email remain valid for doorstep delivery; they are not eligible for hub collection authorization.
- Draft updates use the existing **If-Match** version precondition and update the recipient identity/contact snapshot atomically with other draft fields.
- After quote acceptance / draft editability ends, ordinary sender APIs cannot change recipient identity or authorization contact.
- A controlled recovery operation must require an authenticated, authorized actor, reason code, audit event, revocation of every outstanding challenge and a new challenge to the replacement address. No silent edits.

## 4. Challenge and release boundary

A challenge is scoped to:
- booking;
- the final delivery leg / recipient collection action;
- selected destination hub;
- immutable recipient contact snapshot/version;
- action **RECIPIENT_HUB_COLLECTION**.

Challenge state and custody state remain separate. A challenge is permission to release one parcel at one hub; the custody event records the actual physical handover.

Required behavior:
- Generate a cryptographically secure, short-lived code on the backend.
- Store only a keyed HMAC/hash; never persist plaintext.
- Do not return code, HMAC, challenge secret or provider payload to sender APIs, tracking, analytics, logs or operator list endpoints.
- Email the code to the snapshotted recipient email through the accountless delivery path.
- Enforce expiry, bounded attempts, resend cooldown, per-challenge and aggregate recipient/booking/hub/IP rate limits, and anti-enumeration responses.
- Bind operator authorization to the selected destination hub and the active hub-operator membership/permissions.
- Verification and custody release must be one atomic, idempotent operation; concurrent requests cannot release twice.
- Failed send, bounce, provider outage, expiry, attempt exhaustion, mismatch or operator authorization failure leaves the parcel in hub custody.
- Successful code verification without the physical handover must not create a custody-release event.
- A completed challenge replay returns the same completed result without creating a second handover.

Approved challenge policy (2027-01-02): five-minute expiry, five incorrect attempts before lock, a 60-second resend cooldown, and at most three send attempts per recipient in any rolling hour. Every queued send attempt counts toward the quota, including provider failures. These limits are enforced server-side and stored with challenge/delivery history.

## 5. Email delivery architecture

Reuse the existing encrypted outbox and Resend adapter, but introduce an accountless-recipient delivery path. Do not make a fake **Notification** row or fake platform user.

Recommended separation:
- **RecipientAuthorizationService:** challenge lifecycle, authorization and custody orchestration.
- **RecipientAuthorizationRepository:** challenge persistence, locks/CAS and transaction boundaries.
- **RecipientAuthorizationEmailService** (or narrowly scoped notification adapter): renders a fixed-purpose template and enqueues delivery to the snapshotted address.
- Existing **email.send** outbox worker: sends encrypted payload using the configured Resend adapter.
- Provider delivery events/webhooks: update delivery evidence/status only; never authorize release.

Persist provider message ID and normalized delivery state against the challenge/delivery record (or an explicit delivery model), not in sender-visible booking data. Webhook processing must authenticate signatures, be replay-safe and correlate only by provider message ID / immutable delivery reference. Do not trust client-supplied delivery status.

SMS extension:
- Define a channel adapter boundary (**sendAuthorizationMessage**) and normalized result/status contract.
- Do not create an SMS provider account, require SMS credentials or block application startup when SMS is unconfigured.
- Add SMS only after a provider is selected and its Nigerian network delivery, security, pricing and operational support are tested.

## 6. Contact and account security

- For self-recipient, use only the sender account's verified email snapshot at booking creation/update.
- For a different recipient, the entered email is a destination claim, not verified identity. Possession is demonstrated only by successful challenge completion.
- Sender endpoints may show masked recipient contact, but must never expose challenge codes or operator verification details.
- Do not reveal whether a given email has another account.
- Contact changes after acceptance require controlled recovery, reason-coded audit, outstanding-challenge revocation and new challenge issuance.
- No email address should be placed in logs, analytics tags, public tracking URLs or unencrypted job payloads.
- Email provider acceptance/delivery does not prove a human read the message. The code challenge is the authorization proof.
- Email account compromise remains a risk. SMS is not automatically a stronger fallback; channel fallback requires a separate policy and explicit recipient choice.

## 7. Implementation sequence

1. Add **recipientIsSender** and **recipientEmail** to Prisma, migrations, booking create/update schemas, repository/service mapping, serializers, OpenAPI and customer request/response types.
2. Resolve self-recipient email server-side from the sender's verified account; validate recipient email for different-recipient hub collection.
3. Add contract and integration tests for self-recipient, other-recipient, missing/unverified sender email, spoofed client email, legacy doorstep compatibility, draft edits and post-acceptance immutability.
4. Implement challenge persistence, HMAC generation/verification, rate limits, revocation and concurrency-safe consume.
5. Add accountless-recipient email delivery through the existing encrypted outbox; add delivery status correlation and authenticated provider webhook handling where required.
6. Implement hub-scoped operator verification and atomic custody release.
7. Build operator/customer UI and authenticated acceptance tests.
8. Remove **RECIPIENT_COLLECTION_RELEASE_NOT_READY** only after all security, operational and end-to-end release gates pass.

## 8. Explicit non-goals

- Recipient platform-account creation or forced login.
- SMS provider selection or production SMS delivery in this phase.
- Treating sender/recipient name or phone equality as identity proof.
- Treating email delivery status as authorization.
- Opening recipient hub collection UI before end-to-end release readiness.
- Changing the existing authenticated recipient custody path without a separately reviewed migration.

## 9. Implementation status — 2027-01-02

- **Booking identity contract:** implemented and merged in backend PR #505. Self-recipient email is resolved from the authenticated sender's verified account; the client cannot override it.
- **Challenge persistence and cryptography:** implemented and merged in backend PR #506. The challenge stores HMAC digests, scope, expiry, attempt counters and delivery state.
- **Issue/resend policy:** implemented in the current backend implementation slice. Hub operators can queue a code only for a paid, final-leg parcel with a received collection-hub intake, accepted package attributions and complete open custody evidence. Resends rotate the code and delivery version; stale queued versions are discarded.
- **Approved limits:** five-minute expiry, five failed attempts, 60-second cooldown, three send attempts per recipient per rolling hour.
- **Email transport:** accountless-recipient delivery uses the encrypted outbox and existing Resend transport. Provider acceptance is recorded separately from authorization.
- **Implemented in the current verification slice:** hub-scoped code verification, constant-time HMAC comparison, fifth-attempt lockout, contact/custody revalidation, and configurable booking/hub/request-IP send ceilings.
- **Atomic release implementation:** the current backend slice adds a separate hub-operator release operation. It creates a confirmed HUB-to-RECIPIENT handover, closes every accepted package custody interval, releases the intake, consumes the verified challenge and completes the booking in one serializable transaction. A unique challenge-to-handover relation provides replay-safe release. The challenge is also bound to the exact intake record through a composite database foreign key; verification/release cannot substitute another intake for the same booking, leg or hub.
- **Still outstanding:** hub-operator UI, authenticated Resend webhooks, controlled recipient contact recovery, PostgreSQL release/concurrency integration tests, end-to-end operator acceptance and real recipient email deliverability verification. Customer collection UI remains hidden.
- **Release gate:** `RECIPIENT_COLLECTION_RELEASE_NOT_READY` remains enforced. A `VERIFIED` challenge is authorization evidence only; the separate release endpoint now records the physical custody handover and completes the booking atomically. Do not expose recipient hub collection in customer UI or claim parcels can be collected until the operator UI, provider delivery and end-to-end release workflow are verified.
- **Production database:** the previously applied request-IP migration from closed PR #507 was restored to repository history with its exact production checksum. The delivery-attempt ledger migration and nullable request-IP column/index were applied and verified before PR #509 deployment. PR #510 migrations `20270102200000_recipient_authorization_custody_handover` and `20270102210000_recipient_authorization_intake_scope` were also applied and verified before deployment of atomic release.
- **Production configuration:** the recipient authorization HMAC secret is configured in Render. Backend commit `d46f7e7` is Live. Resend credentials/sender configuration are present, but real recipient delivery and domain deliverability have not yet been verified. No recipient authorization email has been sent as part of this implementation.
