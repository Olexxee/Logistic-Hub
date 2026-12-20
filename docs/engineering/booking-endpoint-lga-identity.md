# Booking endpoint canonical State/LGA identity

**Implementation phase:** A — booking geography prerequisite for LGA-based driver operations  
**Date:** 15 December 2026  
**Base revision:** `559e2fe86a28bf79470edf0dc0e914dd5827a8d6`  
**Status:** Implemented on a feature branch; CI and review pending  
**Production impact:** None. No production schema, records or deployments changed.

## Purpose

Persist the canonical pickup and destination State/LGA identities already resolved by the Parcel and Ride booking assessments. Dispatch must be able to consume the authoritative endpoint identity from the booking record; it must not infer an LGA from a State-wide ServiceZone ID or treat event JSON as its operational source of truth.

## Data contract

Both `ParcelBooking` and `RideBooking` gain four nullable fields:

- `pickupStateId`
- `pickupLgaId`
- `destinationStateId`
- `destinationLgaId`

New booking creation through the existing Parcel and Ride services must populate all four values from the server-side canonical geography assessment inside the same Serializable transaction as the booking and creation event.

The client-supplied State/LGA assertions remain validation assertions only. They are not copied into the persisted identity. The coordinate-derived, canonical assessment is authoritative.

## Integrity constraints

The migration adds:
- Pair checks requiring each endpoint State/LGA pair to be either fully populated or fully null.
- Composite foreign keys from (LGA ID, State ID) to the canonical `lgas(id, stateId)` key, preventing a valid LGA from being paired with the wrong State.
- Endpoint indexes for later dispatch filtering.

The fields are nullable to preserve historical bookings and non-assessed legacy paths during the compatibility phase. New Parcel/Ride service creation fails closed if the assessment does not return both endpoint identities.

## Compatibility and backfill

- Existing `pickupServiceZoneId` and `destinationServiceZoneId` remain unchanged.
- Existing booking IDs, status, payment, assignments, custody, recovery and pricing records are untouched.
- No historical backfill is included. Existing records remain null until a separately reviewed read-only reconciliation identifies unambiguous canonical endpoint identities.
- Do not infer LGA from a State-level zone, approximate coordinates, customer text addresses, or unverified event payloads.
- Dispatch continues using its current contract until the separate driver-coverage/dispatch phase is implemented and tested.

## Explicit non-goals

This phase does not:
- Change DriverCoverage or driver availability.
- Change dispatch eligibility or assignment workflows.
- Change route availability, tariffs or pricing.
- Change payment, transaction, ledger, settlement, custody or recovery logic.
- Execute any production migration.

## Verification required

- Prisma schema validation.
- Unit tests for the endpoint identity mapper, missing/partial identity fail-closed behaviour and Parcel booking persistence.
- Existing Parcel/Ride location assessment and booking tests.
- Review migration SQL and generated Prisma relation constraints.
- Before deployment, inspect the production migration history and reconcile the earlier `geo_multi_02_lga_service_activation` migration dependency. Apply migrations only through the approved release process.
