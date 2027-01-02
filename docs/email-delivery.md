# Transactional Email

## Provider

The backend supports Resend through the provider-neutral email service. The implementation uses Node's built-in fetch; no provider SDK or API key is bundled into the repository.

Set these environment variables in the deployment environment:

- EMAIL_PROVIDER=resend
- RESEND_API_KEY to the secret API key from Resend
- RESEND_FROM_EMAIL to a sender address on a domain verified in Resend
- APP_BASE_URL to the public web app URL used in links

Keep EMAIL_PROVIDER=none until the sender domain is verified and deployment secrets are configured. Never commit real credentials.

## Usage

Import emailService from src/shared/email/email.service.js and call send({ to, subject, html, text, idempotencyKey }). Use a stable idempotency key for retries of the same logical message. Do not send passwords, raw verification tokens, payment secrets, or sensitive provider payloads to application logs.

Email delivery failures must not be silently interpreted as success. For non-critical notifications, record the in-app notification and handle email delivery as a retryable side effect. For security-critical verification flows, only report email dispatch as successful when the provider accepts the request.

## Current status

This adds the Resend transport and configuration contract. Registration, verification, password reset, booking lifecycle notifications, and payment notifications must call this service as their respective workflows are implemented. No email is sent until EMAIL_PROVIDER=resend is explicitly configured.

## Accountless recipient authorization

Recipient hub-collection authorization uses the same encrypted `email.send` outbox and Resend transport, but it does not create a user notification or require a recipient account.

- The challenge record stores only a keyed HMAC of the six-digit code and a keyed hash of the normalized recipient contact. `RECIPIENT_AUTHORIZATION_HMAC_SECRET` must be a stable random secret of at least 32 characters, shared by all API instances; rotating it invalidates outstanding codes and resets keyed rate-limit fingerprints.
- The plaintext code is included only in the AES-256-GCM encrypted outbox payload while delivery is pending.
- The worker checks that the challenge is still pending and unexpired before sending.
- After Resend accepts the message, the challenge records `ACCEPTED` provider status and provider message ID. This is not proof of mailbox delivery or authorization.
- The worker erases the encrypted outbox payload after provider acceptance or terminal failure so the code is not retained in the dead-letter/success record.
- Provider metadata and challenge codes are not passed to the email provider adapter as extra fields or written to logs.
- SMS remains an optional future transport and is not required for this email-first implementation.

The hub-operator API now supports challenge issuance and code verification. Issuance requires an active, verified operator at the selected collection hub, a successful payment, a matching final delivery leg, and a recorded RECEIVED intake. The approved policy is a five-minute lifetime, five attempts, a 60-second resend cooldown and three sends per recipient per rolling hour; booking, hub and keyed request-IP ceilings are configurable. Successful verification marks the challenge VERIFIED only. It does not release custody, and `RECIPIENT_COLLECTION_RELEASE_NOT_READY` remains in force until the separate atomic recipient-release workflow is implemented and tested. New-booking serviceability may be paused after intake without blocking an already-held parcel's authorization; the hub must remain active and the operator must remain authorized.
