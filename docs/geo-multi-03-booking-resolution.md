# GEO-MULTI-03 — Canonical LGA-first parcel booking resolution

**Status:** Implemented, merged to `main` at `f6f234cd626872ed275b3a61099da75be95b69c6`, and deployed to Render. Operational rollout remains subject to each zone's independent readiness and activation checks.  
**Scope:** Parcel booking location assessment, booking-time validation, quote revalidation, service-zone readiness, and selected-LGA boundary containment.  
**Production safety:** No production database, migration, boundary geometry, service-zone association, pricing, route, or booking data is changed by this phase.

## Resolution contract

1. Load the operational Nigerian administrative-boundary snapshot.
2. Resolve each pickup and destination coordinate to exactly one canonical State and LGA.
3. Load active parcel-service zones with their `coverageScope` and complete `lgaAssociations`.
4. Restrict candidates to the resolved State and LGA before polygon matching:
   - `SELECTED_LGAS` is eligible only when the canonical LGA is explicitly associated.
   - Legacy single-LGA zones remain eligible only for their assigned LGA.
   - `STATE_WIDE` remains the fallback within its State.
5. Resolve polygon matches. A matching selected-LGA zone takes precedence over a State-wide fallback; multiple same-level matches and cross-State ambiguity fail closed.
6. Validate selected-LGA zone geometry against the geometric union of all associated canonical LGA boundaries. No clipping or geometry mutation is performed.
7. Validate zone hints only after authoritative resolution. Booking creation and quote revalidation use the same authoritative service-zone IDs.

## Compatibility and safety

- Existing State-wide and legacy single-LGA zone semantics are preserved.
- An unrelated selected-LGA zone cannot create a false overlap or mask a valid State-wide fallback.
- A selected-LGA zone with missing associations, missing canonical LGA mapping, or geometry outside the associated LGA union is not booking-ready.
- Multi-LGA booking resolution is implemented; zone activation remains an explicit, separately validated Admin action.
- No automatic LGA associations are assigned to Delyx or Emerson. No existing geometry is clipped, replaced, or activated.
- Provisional operational geography remains subject to its existing scope and verification rules; this phase does not approve or attest any boundary mapping.

## Required acceptance

- Canonical State/LGA resolution occurs before service-zone selection in booking assessment and quote revalidation.
- Selected-LGA eligibility is tested for matching and non-matching LGAs.
- State-wide fallback, legacy single-LGA behavior, selected-LGA precedence, same-level ambiguity, and cross-State ambiguity remain covered.
- Selected-LGA geometry is contained by the union of every associated canonical LGA polygon.
- Booking assessment and quote revalidation both use the same resolver contract.
- Backend regression, API/OpenAPI validation, Prisma/schema constraints, application topology, and Nigeria boundary hierarchy workflows pass on the final PR head.
- No production migration or operational-data write is performed as part of this phase.

---

## 6. 15 December 2026 source correction — LGA-first resolution is not yet complete

The earlier implementation status and resolution contract above must be read with this source-level limitation. In the current `service-zone-resolution.js#resolveServiceZoneForAdministrativeLocation`, the `stateZones.length === 1` branch returns the only region without checking `coverageScope`, `lgaAssociations` or the resolved `lgaId`. Parcel and ride booking assessment call this function.

Therefore, the presence of selected-LGA membership data and LGA-aware logic in `resolveServiceZoneForPoint` does not establish that the current booking path enforces selected-LGA membership. A single selected-LGA region could be returned for a different LGA in the same State. This must be fixed and regression-tested before per-LGA service activation is enabled.

The target also adds a second resolution step: after canonical State/LGA resolution and region-membership validation, require an active service assignment for that exact LGA and requested service. See [the topology audit](engineering/service-region-lga-service-capability-topology-audit.md).
