# Asynchronous events, notifications and exception topology

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Scope:** Transactional outbox, in-app/email notifications, integration webhook delivery, booking events, operational audit, support and operational cases  
**Mode:** Read-only source audit; documentation only

## 1. Executive summary

The backend has several event-like records, but they serve different purposes and must not be treated as one generic event bus:

- `BookingEvent`: booking/fulfilment timeline and source for integration shipment event projection.
- `OperationalAuditEvent`: actor/action/before/after governance and traceability.
- `Notification`: user-facing in-app message, with independent email delivery status.
- `OutboxJob`: encrypted, idempotent asynchronous email work.
- `IntegrationShipmentEvent`: externally versioned shipment event for integration clients.
- `IntegrationWebhookDelivery`: one delivery attempt stream per event/endpoint.
- `ProviderWebhookEvent`: inbound provider-event deduplication and processing trace.
- `SupportTicket`: customer support conversation and ownership.
- `OperationalCase`: operational exception, investigation and resolution workflow.

The main domain transaction writes its aggregate and relevant event/audit/delivery rows. Network delivery is performed after commit by embedded workers. This separates business-state mutation from email/webhook availability.

**High-priority runtime finding:** `createDriverEligibilityAlertWorker` and its poll/start/stop functions are defined in `server.js`, but the server's listening startup sequence starts only the outbox worker, driver-assignment expiry worker and integration webhook-delivery worker. It does not call `startDriverEligibilityAlertWorker()`. The intended pre-custody eligibility-change detector therefore does not run in the inspected server startup path. The worker's purpose is to create a high-priority operational case, in-app notifications and an audit event when a paid assigned parcel becomes ineligible before custody.

No code was changed.

## 2. Event and record ownership

| Record | Meaning | Transaction boundary / consumer |
|---|---|---|
| `BookingEvent` | Domain timeline transition, e.g. assignment, custody, completion, cancellation | Written with domain transaction; integration projector consumes supported source event types |
| `OperationalAuditEvent` | Who performed an administrative/system action and before/after state | Written in the same transaction as governed mutation |
| `Notification` | User-facing in-app notification, unread/read state and email status | Created in domain transaction; API serves in-app list/read state |
| `OutboxJob` | Encrypted email payload and idempotency key | Enqueued in the same transaction as notification; outbox worker sends after commit |
| `IntegrationShipmentEvent` | Sanitized, sequenced external shipment event | Projected in the source booking transaction |
| `IntegrationWebhookDelivery` | Delivery of one integration event to one endpoint/secret version | Created in same transaction as projected event; webhook worker delivers after commit |
| `ProviderWebhookEvent` | Inbound provider event identity/deduplication | Created/claimed by provider webhook handler before applying payment/refund transition |
| `SupportTicket` / message | Customer support conversation and support ownership | Customer/support API; can be escalated to an operational case for parcel bookings |
| `OperationalCase` | Operational investigation/exception with priority, assignment and resolution | Created by operational workflows; Admin/Support advances strict case lifecycle |

A timeline event is not an audit event. A notification is not proof that email was delivered. An integration webhook delivery is not the same as a provider webhook event. A support ticket is not an operational case until an authorized escalation links them.

## 3. Transactional email outbox

### 3.1 Enqueue

`notifications.service.createAndDeliver`:
1. opens a database transaction;
2. finds or creates the in-app notification using its `deliveryKey`;
3. rejects reuse of the key for a different recipient/message;
4. returns replay for already sent/not-requested email;
5. if recipient email is unavailable, records `emailStatus=FAILED`;
6. otherwise encrypts the email payload and upserts an `OutboxJob(topic=email.send)` with a unique idempotency key;
7. marks notification email status `PENDING`; and
8. commits notification and outbox row together.

This ensures a committed email-intended notification has its corresponding outbox job. The worker does not receive plaintext payload from the database.

### 3.2 Delivery and failure

The outbox worker:
- claims rows with PostgreSQL `FOR UPDATE SKIP LOCKED`;
- claims `PENDING` jobs whose `availableAt` is due, or reclaims `PROCESSING` jobs with an expired 60-second lease;
- increments attempt count and pins `lockedBy`;
- decrypts the payload and sends email with the outbox idempotency key;
- marks the notification `SENT` and job `SUCCEEDED` on provider acceptance;
- retries failures with exponential delay (1 second base, capped at 1 hour);
- marks the job `DEAD` after 8 attempts and marks the notification `FAILED`.

A provider acceptance response means the provider accepted the send request; it is not proof of recipient inbox placement.

The outbox worker supports the `email.send` topic only. Unsupported topics become terminal failures. Payload encryption and email-provider configuration are required for worker startup; missing configuration disables the worker and emits a warning.

## 4. Integration outbound webhook delivery

### 4.1 Event projection and fan-out

`projectIntegrationShipmentEvent` maps supported `BookingEvent` types to versioned external event names, including shipment creation, partner assignment, driver assignment, transit, custody confirmation, driver reassignment, leg completion, cancellation and return request.

Within the source booking transaction it:
1. verifies the booking is integration-owned (integration client present and no customer sender);
2. deduplicates by `sourceBookingEventId`;
3. increments the booking's integration event sequence;
4. creates a sanitized `IntegrationShipmentEvent`;
5. finds active subscribed webhook endpoints; and
6. creates one `IntegrationWebhookDelivery` per endpoint, pinning the current secret version.

A committed integration event therefore has its fan-out delivery rows before network delivery begins.

### 4.2 Worker controls

The integration webhook worker:
- leases due deliveries with `FOR UPDATE SKIP LOCKED`, reclaiming expired 60-second processing leases;
- retries up to 8 attempts with exponential delay, capped at one hour;
- pauses deliveries while an endpoint is SUSPENDED by returning them to PENDING with a short delay;
- dead-letters delivery when the client/endpoint is inactive, event is unsubscribed, or pinned secret version is missing;
- requires HTTPS and rejects credentials, query/hash, non-443 ports, IP literals, localhost and private/internal hostnames;
- resolves DNS on every attempt and pins the HTTPS socket to a validated public IP while preserving TLS hostname verification;
- signs the exact timestamp/body with HMAC-SHA256 and includes event/delivery IDs, type and sequence headers;
- treats HTTP 408, 429 and 5xx as retryable; other HTTP failures are terminal; and
- records final `SUCCEEDED` or `DEAD` status and last HTTP/error evidence.

The worker is started only when `WEBHOOK_SECRET_ENCRYPTION_KEY` is configured. Endpoint and client state are checked again at delivery time, not trusted from event creation time.

## 5. Inbound provider webhooks

Inbound Paystack webhook handling is a separate path:
- raw request body is signature-verified;
- provider event identity is deduplicated;
- transaction state is verified server-side rather than trusting redirect/client claims;
- amount, currency and provider reference are compared with the expected attempt;
- duplicate events do not repeat financial mutations; and
- payment/refund state transitions and ledger writes occur through the canonical payments repository path.

The inbound provider event table is not the outbound integration delivery queue. Their retry, trust and idempotency semantics are different.

## 6. Operational exception and support topology

### 6.1 Operational cases

Operational cases use strict sequential transitions:

`OPEN → TRIAGED → IN_PROGRESS → RESOLVED → CLOSED`

- case resolution text is required before `RESOLVED`;
- only a resolved case can move to `CLOSED`;
- assigned user must be an active, email-verified ADMIN or SUPPORT account;
- updates run in a serializable transaction and emit an audit event.

Cases are created by several operational workflows, including failed custody handover, driver eligibility change and other route/dispatch exceptions. Case state is not automatically the same as assignment execution-hold state; the workflow that creates a case must explicitly set/retain the required execution controls.

### 6.2 Support tickets

Customers create support tickets and can attach an owned booking. Customers can read only their own ticket and public messages; ADMIN/SUPPORT can read internal notes and manage ticket status/assignment.

Support tickets have a separate transition contract and require a resolution summary before resolution/closure. Only ADMIN/SUPPORT users can be assignees.

Support can escalate only a ticket linked to a verified parcel booking into an `OperationalCase`. The escalation is serializable/idempotent: the ticket is linked to the case and both sides receive audit events. Other ticket categories or ride bookings cannot use this parcel operational-case escalation path.

### 6.3 Notification delivery is not exception ownership

An operational case may exist even if email delivery fails. The in-app notification and outbox email have separate states. Operational ownership must be tracked through the case and assignment controls, not inferred from whether an email was sent.

## 7. Embedded worker startup topology

The inspected `src/server.js` startup sequence calls:
- `startOutboxWorker()`;
- `startDriverAssignmentExpiryWorker()`; and
- `startWebhookDeliveryWorker()`.

The source also defines `startDriverEligibilityAlertWorker()`, its poll loop and shutdown function, but does not invoke its start function in the server listening callback. The function has no separate exported entry point in the inspected source.

### 7.1 Eligibility alert worker's intended behavior

The worker scans paid parcel assignments in pre-custody states `ACCEPTED` and `ARRIVED_AT_PICKUP`, excluding assignments already on execution hold. It re-locks and re-reads each assignment, calls `findParcelExecutionEligibility`, and for selected eligibility failures creates:
- a high-priority `ROUTE_DISRUPTION` operational case;
- an in-app notification for the driver and active Admin/Support recipients; and
- an operational audit event.

It uses a delivery key per assignment/reason code to avoid duplicate alerts. It polls every 60 seconds and backs off on repeated failures.

Because the startup callback does not call the start function, this detector does not run in the current inspected server process. The driver action path may still reject an ineligible execution at its own transition boundary, but the proactive case/notification workflow is absent.

### 7.2 Worker control matrix

| Worker | Startup state | Polling / lease | Retry / terminal behavior |
|---|---|---|---|
| Email outbox | Started if email provider + encryption key are configured | Active 1s, idle 30s; 60s lease; batch 10 | 8 attempts, exponential retry, then DEAD |
| Driver assignment expiry | Started | Active 30s, idle 60s; worker-specific lock/transaction | Releases only eligible unpaid reservations; preserves ambiguous payment attempts |
| Integration webhook delivery | Started only with webhook secret encryption key | Active 1s, idle 30s; 60s lease; batch worker | 8 attempts; retryable HTTP/DNS/network errors; terminal policy/4xx failures |
| Driver eligibility alert | Defined but not started by current server startup callback | Intended 60s polling | Intended case + in-app notifications + audit; currently dormant |

All workers run in the same Node/Render service process; they are not separate Render worker services.

## 8. Findings and next actions

1. **High — driver eligibility alert worker is dormant.** Add `startDriverEligibilityAlertWorker()` to the controlled startup sequence or explicitly remove/replace the worker if the alert workflow is no longer required. Add a server-startup test proving the worker is started exactly once and stopped during shutdown.
2. **Medium — worker configuration is a runtime capability gate.** Monitor and expose whether outbox and integration webhook workers are enabled; a missing encryption key disables delivery even though API processes remain healthy.
3. **Medium — support escalation is parcel-only.** If ride or partner operational exceptions need the same workflow, define their case linkage explicitly rather than overloading parcel case fields.
4. **Medium — cases and execution holds are distinct.** Verify every high-priority case creation path applies or preserves the correct execution hold; a case alone does not block dispatch.
5. **Preserve event distinctions.** Keep BookingEvent, OperationalAuditEvent, Notification, OutboxJob, ProviderWebhookEvent, IntegrationShipmentEvent and IntegrationWebhookDelivery separate in data lineage and dashboards.

The audit inspected current server startup/shutdown, worker implementations, notification service, integration projector, support service and operational-case service. It did not inspect production worker logs, provider delivery logs or queue backlog and did not run tests.
