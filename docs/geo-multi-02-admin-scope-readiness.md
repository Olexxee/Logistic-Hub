# GEO-MULTI-02 — Administrative scope administration and readiness

## Scope
Adds transactional administration of service-zone/LGA relationships and exposes them in administrative readiness. It deliberately does not enable multi-LGA booking or activation.

## API contract
- Create/update accepts `coverageScope` (`STATE_WIDE` or `SELECTED_LGAS`) and `lgaIds`.
- Legacy `lgaId` remains accepted for compatibility.
- `SELECTED_LGAS` requires at least one unique LGA; `STATE_WIDE` cannot carry selected-LGA associations.
- Every selected LGA must belong to the service zone's parent State.
- Association replacement occurs in the existing serializable transaction.
- Association changes require an inactive zone and no active hubs.
- Audit snapshots include coverage scope and selected LGA IDs.

## Safety boundary
Multi-LGA zones remain blocked with `MULTI_LGA_BOOKING_RESOLUTION_PENDING`. The parcel resolver still treats a null legacy `lgaId` as State-wide. Allowing activation before GEO-MULTI-03 would therefore be unsafe.

No service-zone geometry, activation state, pricing, route or booking is changed. Delyx and Emerson are not assigned LGA associations automatically.

## Verification
Readiness regression verifies associations are returned and multi-LGA activation remains blocked. Full backend CI and disposable PostgreSQL migration rehearsal are required. Production remains untouched.
