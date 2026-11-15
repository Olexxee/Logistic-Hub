# SFW-03 — Sender geography consistency validation

**Status:** Implementation in review.  
**Scope:** Validate sender-selected pickup and destination State/LGA references against authoritative coordinate-to-service-zone resolution.  
**No schema migration:** The sender selections are request assertions and are recorded in the booking-created event metadata; canonical operational geography remains the resolved service-zone relation.

## Request contract

Each endpoint may include both `stateId` and `lgaId`:

- `pickupStateId` + `pickupLgaId`
- `destinationStateId` + `destinationLgaId`

Each pair is optional for compatibility with older API clients, but a partial pair is invalid. New sender booking clients must send both pairs.

## Validation order and trust boundary

1. Validate the request shape and require State/LGA IDs together.
2. Resolve pickup and destination coordinates independently against active Nigerian parcel service-zone boundaries and current parcel availability.
3. Verify each selected LGA exists, belongs to its submitted State, and is under an active Nigerian State/Country.
4. Compare the submitted State ID with the State of the coordinate-resolved service zone.
5. Compare the submitted LGA ID only when the resolved service zone has an explicit LGA relation. A service zone with no LGA association may cover multiple LGAs; the sender's LGA must still be a valid child of the selected State, but it is not treated as a polygon-level assertion.
6. Persist only the server-resolved service-zone IDs on the booking. Record sender-selected IDs in the booking-created event metadata for audit.
7. Use only the server-resolved pickup zone for pricing and route operations.

The submitted State/LGA IDs never select, filter, or override the service zone.

## Error behavior

- `400 VALIDATION_ERROR`: missing half of a State/LGA pair, or an LGA that does not belong to the selected active Nigerian State.
- `409 SENDER_GEOGRAPHY_MISMATCH`: the coordinate-resolved State differs from the sender's selected State, or the resolved service zone has an explicit LGA that differs from the sender's selected LGA.
- Existing service-zone errors remain authoritative: `SERVICE_ZONE_NOT_FOUND`, `SERVICE_ZONE_AMBIGUOUS`, `SERVICE_ZONE_BOUNDARY_INVALID`, and legacy zone-hint mismatch.

## Compatibility

Existing API clients that omit all four sender geography IDs continue to use the established coordinate-only contract. New frontend clients submit the four IDs. This is a transitional compatibility decision; removing omission support requires a separately versioned API/client migration.

## Acceptance tests

- Both State/LGA pairs accepted when each LGA belongs to its submitted active Nigerian State.
- Half-pairs rejected at request validation.
- Inactive, foreign-country, unknown, or wrong-parent LGA rejected.
- Pickup and destination State assertions checked independently.
- State mismatch rejected even when coordinates fall inside an active service zone.
- Explicit service-zone LGA mismatch rejected.
- Service zone with no explicit LGA relation does not falsely reject a valid LGA in the resolved State.
- Coordinates remain the only input to service-zone resolution; pricing uses the resolved pickup zone.
- Event metadata records the sender assertions while booking zone IDs remain server-resolved.
- Existing clients without State/LGA assertions retain coordinate-only compatibility.

## Rollout note

The frontend and backend PRs must both be merged before relying on the new consistency check in the sender flow. No new environment variable, external geocoder, PostGIS extension, or database migration is introduced.
