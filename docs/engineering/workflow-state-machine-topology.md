# Workflow and state-machine topology

**Status:** Initial policy-derived workflow graphs; code-level transition verification remains outstanding.

## Run

\`\`\`sh
npm run architecture:workflows
npm run architecture:workflows:summary
\`\`\`

The analyzer derives documented transitions from the parcel booking state machine, ride lifecycle, driver assignment lifecycle and delivery-leg lifecycle. It labels whether each graph is based on a full documented transition table, a happy path or an ordered path. Wildcard transition sources and external-entry conditions are identified separately from persisted status values. It also builds separate service-zone activation prerequisite DAGs for parcel and non-parcel services, including the reason for each dependency edge.

## Graph semantics

These graphs are intentionally different:

- A **state machine** is a directed transition graph. It may contain cycles such as MATCHING -> AWAITING_CUSTOMER_ACCEPTANCE -> MATCHING when a sender declines or an offer expires. Strongly connected components are used to identify return/retry paths.
- A **prerequisite DAG** represents conditions that must be satisfied before an operation. Topological sorting is appropriate here because prerequisites must be acyclic.
- A **runtime event graph** will eventually map actual events, outbox producers, workers and consumers. It is not inferred by the current documentation parser.

Do not force every workflow into a DAG. Doing so would incorrectly erase legitimate retries, cancellations, reassignments and return transitions.

## Separate lifecycle ownership

- Parcel booking is the customer-level shipment lifecycle.
- Delivery leg is one independently tracked operational segment.
- Driver assignment is a reservation/fulfilment lifecycle.
- Ride booking has a distinct passenger-trip lifecycle.
- Payment, cancellation, refund, dispute, support, custody, partner settlement and integration delivery remain separate lifecycles and must not be collapsed into the booking status.

## Service-zone activation prerequisites

The analyzer creates two variants:

- Parcel activation: requires a configured boundary, service availability, explicit Admin activation and transactional readiness revalidation. Parcel corridor tariffs are not a universal geographic-zone activation prerequisite.
- Non-parcel activation: includes effective non-parcel pricing as an additional conditional prerequisite.

This preserves GEO-09's separation between geographic activation and service-specific pricing.

## Evidence and limitations

The initial graphs are parsed from approved/maintained documentation. A documented transition is not proof that code currently implements it, that a production feature is enabled, or that a provider integration is live.

The next step is to reconcile each documented transition against:
- Prisma enum/status fields and database constraints;
- service methods and compare-and-set updates;
- route authorization and actor permissions;
- transaction boundaries and idempotency keys;
- emitted booking/audit/outbox events;
- worker consumers and retry behavior;
- tests that prove allowed and rejected transitions.

No application behavior or production data is changed by this analyzer.
