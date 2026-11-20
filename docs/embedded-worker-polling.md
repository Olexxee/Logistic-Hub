# Embedded worker polling

Logistic Hub runs its outbox, integration webhook delivery, and driver-assignment
expiry workers inside the API process. Each worker performs one database poll,
processes the claimed/scanned batch, and schedules its next poll after that work
finishes. There is no separate worker service.

## Polling policy

- A poll that finds work is followed by the active interval so a backlog drains
  without waiting for the idle interval.
- A successful empty poll is followed by the worker's idle interval.
- A failed poll uses exponential backoff, capped per worker. Failure backoff
  takes precedence over the previous batch result.
- Polling remains single-flight per worker; a slow run cannot overlap its next
  poll.

Current intervals:

| Worker | Active interval | Idle interval | Failure cap |
| --- | ---: | ---: | ---: |
| Email outbox | 1 second | 30 seconds | 30 seconds |
| Integration webhook delivery | 1 second | 30 seconds | 30 seconds |
| Driver assignment expiry | 30 seconds | 60 seconds | 5 minutes |

The outbox and webhook workers are still conditional on their existing provider
and encryption configuration. Driver assignment expiry remains enabled as
before. This change does not alter queue claiming, row locking, leases, retry
schedules, batch sizes, or delivery semantics.

## Query-volume estimate

A successful empty poll now produces at most:

- Outbox: 2,880 poll queries per 24 hours (30-second idle interval).
- Webhooks: 2,880 poll queries per 24 hours (30-second idle interval).
- Assignment expiry: 1,440 poll queries per 24 hours (60-second idle interval).

That is approximately 7,200 empty-poll queries per 24 hours when all three
workers are enabled, compared with approximately 175,680 at the previous
1s/1s/30s intervals. These are poll executions, not a claim about Prisma's
billing unit. API traffic and per-item processing queries are additional.

## Operational verification

After deployment, compare Prisma query usage and worker logs over equivalent
24-hour windows. Confirm that queued email/webhook work drains promptly during
a backlog and that assignment payment-window expirations remain within the
expected operational tolerance. Do not infer billing directly from poll counts;
verify the exact metric definition in the active Prisma plan.
