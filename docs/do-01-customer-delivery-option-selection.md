# DO-01 — Customer delivery-option selection

## Scope

This phase strengthens the existing shipment-quote assessment-group model. It does not introduce a second quote model or fabricate alternatives where the pricing engine returns only one feasible option.

## Current option group

Every quote assessment receives an assessmentGroupId. Every quote persisted by that assessment shares the group identifier, booking, package facts, route snapshot, currency and expiry. A new assessment supersedes all previously offered options for that booking in the same transaction, including when the new assessment cannot produce a selectable quote.

The customer quote-list response retains the historical items field for compatibility and adds:

- currentAssessmentGroupId: identifier of the latest assessment, including assessments that produced no options.
- currentOptions: customer-safe quote views for that assessment group. If the latest assessment has no persisted quote, this is empty.
- latestAssessment.assessmentGroupId: the assessment identifier associated with the latest result.

Legacy quotes without a group are exposed as a single current option only when no assessment-group identifier is available.

## Acceptance invariant

The acceptance service already revalidates the selected quote against current route, package facts, operational availability and pricing snapshots, then transitions the booking out of DRAFT in a Serializable transaction. Sibling offers in the selected assessment group are superseded.

This phase adds a PostgreSQL partial unique index on shipment_quotes(parcelBookingId) for rows whose status is ACCEPTED. It is a database-level backstop: a booking cannot have two accepted shipment quotes, even if a future code path bypasses the service-level state transition.

The migration deliberately fails if historical duplicate accepted quotes exist. It does not silently choose a winner or mutate booking history. Resolve any such records through a separately audited data-repair procedure before applying the migration.

Prisma schema cannot represent this partial unique index declaratively; the migration is the source of truth for this database invariant.

## Pricing and route integrity

- END_TO_END options remain independently priced partner rate-card candidates.
- LOCAL_DIRECT and HUB_ASSISTED produce only the options their current assessment engines can actually price.
- One tariff is not duplicated to create a false choice.
- Acceptance pins the selected quote's persisted price and route snapshot after fresh revalidation.
- Money remains represented in minor-unit integer strings at API boundaries.

## Validation

Run the quote option-set tests, Prisma validation, OpenAPI validation and the complete test suite on this branch. The database migration must also be applied to a disposable PostgreSQL database containing representative shipment-quote records.
