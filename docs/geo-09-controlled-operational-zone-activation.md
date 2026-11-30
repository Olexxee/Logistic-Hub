# GEO-09 — Controlled operational service-zone activation

> **Scoped launch exception (30 November 2026):** The general nationwide verified-dataset requirement remains in force. The only provisional operational exception is Osun State's Ife Central and Osogbo LGAs, under the exact crosswalk digest and fail-closed runtime scope documented in [the Osun provisional parcel geography rollout](geography/osun-provisional-parcel-geography-rollout-2026-11-30.md). No other State or LGA is eligible through this exception. This code path does not mark the source dataset VERIFIED or approve the underlying identity mappings.


## Governance decision

Operational activation remains a single-authorized-Admin action. An active Admin explicitly changes a service zone from inactive to active through the dedicated status endpoint. The transition is not automatic after boundary-dataset attestation or readiness assessment.

No second-person approval or mandatory activation-reason field is introduced in this phase.

## Activation control

The activation path is:

1. Create the service zone inactive.
2. Configure and validate its service-zone boundary.
3. Configure at least one enabled service type with an effective availability window.
4. Configure effective pricing for non-parcel services. Parcel corridor tariffs remain independently configured and are not a prerequisite for geographic zone activation.
5. Submit the explicit Admin status change.
6. Recheck all enabled services inside a Serializable transaction.
7. Persist the active status and immutable operational audit event together. The audit event includes the service-specific activation-readiness snapshot.

The status route is protected by authentication and the ADMIN role. The service rechecks readiness at mutation time; the readiness endpoint is advisory and is not an authorization token.

## Canonical administrative containment

Parcel operational zones must be wholly contained by their mapped canonical administrative geometry:

- LGA-specific zone: contained by its mapped canonical LGA.
- State-wide fallback zone: contained by its mapped canonical State.

Both paths require a verified, current canonical boundary dataset and approved identity mappings. Missing, stale, incomplete, mismatched, or invalid canonical geometry fails closed. The check validates the entire service-zone polygon, not only its center or vertices.

The existing overlap policy remains in force:

- A contained LGA-specific parcel zone may be nested inside a same-State state-wide fallback and takes precedence.
- Same-level overlaps and cross-State ambiguity are rejected.
- A nested LGA zone may not protrude outside its state-wide fallback.
- Active overlapping legacy parcel zones are checked against their canonical administrative geometry before a new activation is allowed.

## Separation of lifecycle states

These states are distinct and must remain distinct in Admin UX and API behavior:

- **Configured:** zone metadata and boundary have been saved.
- **Readiness assessed:** current blockers and prerequisites have been evaluated.
- **Operationally active:** an authorized Admin explicitly activated the zone after transactional revalidation.
- **Booking ready:** current geography, zone status, availability, boundary, and service-specific prerequisites permit booking.
- **Dispatch coverage configured:** driver/partner coverage exists; this is not implied by activation.

Boundary-dataset attestation verifies a reviewed canonical snapshot. It does not activate a State, service zone, service availability, hub, route, or pricing rule.

## Audit and transaction guarantees

Activation uses a Serializable transaction. The service-zone status mutation and its operational audit event commit together. Failed readiness checks do not update the zone or write an activation audit event. Deactivation remains blocked while active hubs are assigned to the zone.

## Validation requirements

Before merge, run:

- Focused service-zone Admin activation tests.
- Service-zone readiness tests.
- Canonical administrative resolver and boundary containment tests.
- Prisma schema validation.
- OpenAPI validation.
- Full backend test suite.

The critical adversarial case is a state-wide parcel zone whose polygon extends beyond its mapped canonical State: activation must fail without changing the zone or writing an activation audit event.
