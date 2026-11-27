# Parcel booking geography consistency

## Scope

This change closes a consistency gap between operational parcel service zones and independently verified Nigerian administrative geography. It also repairs geography tests that were bypassing the production transaction preparation hook.

## Resolution contract

Parcel booking, address assessment, and partner comparison use the shared location assessment:

1. Resolve pickup and destination coordinates against active parcel service-zone polygons.
2. Resolve the same coordinates independently against the verified administrative boundary snapshot.
3. Require each selected service zone's State relation to match the canonical State resolved from its coordinate.
4. If a service zone is LGA-specific, require its LGA relation to match the canonical LGA resolved from its coordinate. A State-wide zone (no LGA relation) remains valid when its State matches.
5. Require the entire geometry of an LGA-specific service zone to be contained by that canonical LGA polygon; checking only the requested point is insufficient. State-wide zones are not subject to this LGA containment rule.
6. Validate any customer-supplied State/LGA assertions against the same canonical coordinate result.
7. Fail closed before booking persistence or partner comparison when any identity or boundary relationship differs.

The service-zone polygon determines operational coverage. The verified administrative polygons determine canonical State/LGA identity. Neither source substitutes for the other.

## Error contract

- `SERVICE_ZONE_NOT_FOUND`: coordinate is outside active parcel service coverage.
- `SERVICE_ZONE_AMBIGUOUS`: coordinate matches multiple active zones.
- `SERVICE_ZONE_GEOGRAPHY_MISMATCH`: resolved zone State differs from canonical coordinate State.
- `SERVICE_ZONE_LGA_MISMATCH`: an LGA-specific zone differs from canonical coordinate LGA.
- `SERVICE_ZONE_LGA_BOUNDARY_MISMATCH`: an LGA-specific zone polygon extends beyond its canonical LGA polygon.
- `SERVICE_ZONE_LGA_BOUNDARY_UNAVAILABLE`: the canonical LGA polygon required for containment verification cannot be resolved.
- `SENDER_GEOGRAPHY_MISMATCH`: supplied State/LGA assertion differs from canonical coordinate identity.
- `ADMIN_BOUNDARY_VERIFICATION_REQUIRED`: verified administrative reference data is unavailable.

## Transaction and test contract

Production booking creation performs location assessment, pricing lookup, and persistence through the repository created from the Serializable transaction client. When the service is constructed with an explicitly injected repository (the unit-test adapter), the preparation hook uses that injected adapter so tests execute the same validation and data-construction path instead of bypassing it.

A booking test double for `createWithEvent` must invoke `options.prepare(transactionRepository)` and persist/return the resulting `prepared.data` and `prepared.packages`. It must not treat the first argument as the final booking payload: production passes `null` there and supplies the final payload from the `prepare` callback.

## Monetary field contract

`ParcelBooking.connectionFeeMinor` is required in Prisma; `otherChargesMinor` is required with a database default of zero. The serializer's string conversion is therefore consistent with persisted booking records. Do not mask missing required values with a serializer fallback; test adapters must return the prepared record.

## Verification still required

Run the focused geography tests and then the full release gate locally on Node 22. The existing unrelated baseline failures (hub-point response shape and OCHA fixture/manifest integrity) are outside this change and must remain separately tracked.
