# GEO-07 — Administrative resolver readiness corrections

**Date:** 2026-11-25  
**Status:** Code corrections committed; CI and end-to-end acceptance remain unverified.  
**Scope:** Align canonical identity-mapping keys with booking-time resolution and keep administrative identity integrity independent from operational service activation.

## Findings

The booking location assessment previously calculated `expectedCanonicalSnapshotKey` using `nigeriaCanonicalGeographySnapshotDigest()`. The mapping and attestation workflows instead use the versioned key:

```
NIGERIA_ADMINISTRATIVE_DIVISIONS:<NIGERIA_GEOGRAPHY_SOURCE.version>
```

This mismatch meant that an attested dataset with approved mappings could still be rejected by `prepareNigeriaAdministrativeBoundaries()` because the approved mapping rows did not carry the digest string expected by the booking resolver.

The attestation report also treated every canonical State being operationally active as a prerequisite for administrative boundary identity verification. Operational activation is a serviceability decision and must not be conflated with whether the State and its LGAs exist in the authoritative administrative reference.

## Corrections committed

- Booking-time administrative resolution now uses the same versioned canonical snapshot key as the mapping and attestation scripts.
- Canonical geography identity digests no longer include the operational `State.isActive` flag.
- The attestation report no longer fails solely because a canonical State is inactive.
- Tests cover inactive States not blocking attestation, activation not changing the canonical identity digest, and booking assessment using the exact canonical key stored on approved mappings.

## Safety boundaries retained

- The administrative resolver still requires a dataset with `verificationStatus=VERIFIED`, a verification timestamp and a report digest.
- Every State and LGA feature must have one approved mapping for the expected canonical snapshot key.
- Invalid geometry, ambiguous parent relationships, duplicate mappings and unresolved coordinates continue to fail closed.
- Operational serviceability remains governed by active ServiceZone boundaries, availability, pricing and configured coverage. These changes do not activate a State, ServiceZone, driver, hub or route.
- No production or staging database records were edited by these code changes.

## Verification status

| Check | Status |
|---|---|
| Source-level key mismatch identified | Confirmed |
| Runtime key aligned with mapping workflow | Committed |
| Activation removed from identity attestation | Committed |
| Focused regression tests added | Committed |
| GitHub Actions Prisma/API/integrity workflow | Failing before runner allocation; no test steps executed |
| Render production deployment | In progress at the time of this record |
| Live administrative snapshot report | Not yet run |
| Human attestation of imported GRID3 release | Not yet performed |
| Production pickup/destination acceptance | Not yet performed |

Do not mark GEO-07 complete until CI runs successfully, the read-only identity and attestation reports are reviewed against the exact imported GRID3 release, an authorized administrator approves the report digest, and both pickup and destination are accepted through the real booking assessment path.
