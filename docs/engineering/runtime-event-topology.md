# Runtime event topology

**Status:** Initial source-backed durable event pipelines and embedded worker lifecycle inventory.

## Run

```sh
npm run architecture:events
npm run architecture:events:summary
```

The analyzer traces producer-to-consumer paths only where concrete source evidence exists. It deliberately keeps state-machine transition graphs separate from event-delivery graphs.

## Current durable pipelines

### Transactional notification email

`NotificationService` creates a notification and enqueues an encrypted `OutboxJob` in the same database transaction. The outbox worker claims pending or expired-lease jobs, validates the `email.send` topic, calls the configured email adapter, updates notification email status and retries failures. Terminal jobs move to `DEAD`.

### Integration shipment webhooks

A supported booking event is projected into `IntegrationShipmentEvent`. The projector increments the shipment event sequence and creates matching `IntegrationWebhookDelivery` rows in the same operational transaction. The delivery worker claims pending or expired-lease rows, loads the event and pinned secret version, validates the endpoint, resolves public DNS, pins the HTTPS connection to the validated IP, signs the payload and delivers it. Retryable failures are rescheduled; terminal failures become `DEAD`. Replay is separately audited and rate-limited.

## Embedded worker lifecycle

The current server entrypoint contains four worker factories:

| Worker | Startup invocation | Shutdown invocation |
|---|---|---|
| Email outbox | Yes | Yes |
| Driver assignment expiry | Yes | Yes |
| Partner webhook delivery | Yes | Yes |
| Driver eligibility alert | No | No |

The driver eligibility alert worker has an implemented factory and start/stop functions but no startup or shutdown invocation in the inspected `src/server.js`. This remains a review item. Do not enable it until ownership, polling load, idempotency, shutdown and operational-case behavior are explicitly verified.

## Interpretation and safety

- A worker factory does not mean that a worker is running.
- The two pipeline graphs are source-derived and acyclic. State machines may legitimately contain cycles and must not be forced into DAGs.
- The assignment-expiry worker also records `ASSIGNMENT_PAYMENT_WINDOW_EXPIRED` as a booking event; the current integration shipment projector does not map that event type. This is recorded as a separate event, not assumed to be a missing integration contract.
- The analyzer does not read production data, inspect live queue depth, trigger workers, send email, deliver webhooks or change worker startup.
- The initial report is not a complete domain event catalogue. Cancellation, refund, custody, settlement, dispute and other workflow events still require source-to-test reconciliation.
