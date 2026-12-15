import { ConflictError, ValidationError } from "../../shared/http/app-error.js";
import { resolveServiceZoneForAdministrativeLocation } from "../geography/service-zone-resolution.js";
import {
  prepareNigeriaAdministrativeBoundaries,
} from "../geography/nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { createGeographicIntelligenceService } from "../geography/geographic-intelligence.service.js";

/**
 * Resolves both booking endpoints using the shared canonical geography engine
 * and parcel-specific active-zone checks. This is read-only: it creates no
 * booking, quote, capacity reservation, or pricing promise.
 */
export async function assessParcelBookingLocations({ db, input, now, geographicIntelligence } = {}) {
  const snapshot = await db.findVerifiedNigeriaAdministrativeBoundarySnapshot();
  if (!snapshot) {
    throw new ConflictError(
      "Neither a verified administrative dataset nor an enabled provisional State scope is available. Booking location validation is temporarily unavailable.",
      "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
    );
  }
  const expectedCanonicalSnapshotKey =
    `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const preparedAdministrativeBoundaries = prepareNigeriaAdministrativeBoundaries({
    ...snapshot,
    expectedCanonicalSnapshotKey,
  });
  if (preparedAdministrativeBoundaries.status !== "ready") {
    throw new ConflictError(
      "The operational administrative boundary snapshot is not usable for booking location validation.",
      preparedAdministrativeBoundaries.reason ?? "ADMIN_BOUNDARY_RESOLUTION_UNAVAILABLE",
    );
  }

  const intelligence = geographicIntelligence ?? createGeographicIntelligenceService({ repository: db });
  const administrativeBatch = await intelligence.resolveCoordinatesBatch({
    locations: [
      { key: "pickup", coordinates: input.pickup },
      { key: "destination", coordinates: input.destination },
    ],
    inputSource: "BOOKING_REQUEST",
    snapshot,
  });
  if (administrativeBatch.status !== "RESOLVED") {
    const firstFailure = administrativeBatch.failures?.[0] ?? administrativeBatch;
    throw new ConflictError(
      "The booking coordinates could not be resolved to one operational Nigerian State and LGA.",
      firstFailure.code ?? "ADMIN_BOUNDARY_POINT_UNRESOLVED",
    );
  }

  function administrativeLocation(point) {
    return {
      stateId: point.administrative.stateId,
      lgaId: point.administrative.lgaId,
      stateFeatureId: point.provenance.stateFeatureId,
      lgaFeatureId: point.provenance.lgaFeatureId,
      datasetId: point.provenance.datasetId,
      sourceVersion: point.provenance.datasetVersion,
      canonicalSnapshotKey: point.provenance.canonicalSnapshotKey,
      operationalMode: point.provenance.operationalMode ?? "VERIFIED",
      crosswalkSha256: point.provenance.crosswalkSha256 ?? null,
      provisionalScopeIds: point.provenance.provisionalScopeIds ?? [],
    };
  }
  const pickupAdministrativeLocation = administrativeLocation(administrativeBatch.points.pickup);
  const destinationAdministrativeLocation = administrativeLocation(administrativeBatch.points.destination);

  // Resolve exact LGA membership and Parcel Delivery activation after canonical
  // GPS State/LGA resolution. State-region activation alone grants no coverage.
  const serviceableZones = await db.findServiceableParcelZones(now);
  function requireResolvedZone(location, coordinates, label) {
    const result = resolveServiceZoneForAdministrativeLocation(serviceableZones, location, coordinates, "PARCEL_DELIVERY");
    if (result.status === "invalid-boundary") {
      throw new ConflictError("A legacy service-zone boundary is invalid and must be reconciled by an administrator.", "SERVICE_ZONE_BOUNDARY_INVALID");
    }
    if (result.status === "ambiguous") {
      throw new ConflictError(`More than one active parcel service zone is configured for the ${label} State.`, "STATE_SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      throw new ConflictError(`The ${label} State is outside active parcel service coverage.`, "SERVICE_ZONE_NOT_FOUND");
    }
    return result.zone;
  }

  const pickupZone = requireResolvedZone(pickupAdministrativeLocation, input.pickup, "Pickup");
  const destinationZone = requireResolvedZone(destinationAdministrativeLocation, input.destination, "Destination");
  if (input.pickupServiceZoneId && input.pickupServiceZoneId !== pickupZone.id) {
    throw new ConflictError("The supplied pickup zone no longer matches the State resolved from the coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }
  if (input.destinationServiceZoneId && input.destinationServiceZoneId !== destinationZone.id) {
    throw new ConflictError("The supplied destination zone no longer matches the State resolved from the coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }

  async function assertSenderGeography(assertion, resolved, label) {
    if (!assertion.stateId && !assertion.lgaId) return;
    if (!assertion.stateId || !assertion.lgaId) {
      throw new ValidationError("Provide both State and LGA references for " + label.toLowerCase() + ".", [
        { path: label.toLowerCase() + ".stateId", message: "Select both a State and an LGA." },
      ]);
    }
    const lga = await db.findActiveLgaInState(assertion);
    if (!lga) {
      throw new ValidationError("The selected " + label + " LGA does not belong to the selected active Nigerian State.", [
        { path: label.toLowerCase() + ".lgaId", message: "Select an LGA belonging to the selected State." },
      ]);
    }
    if (resolved.stateId !== assertion.stateId || resolved.lgaId !== assertion.lgaId) {
      throw new ConflictError(
        "The " + label.toLowerCase() + " coordinates resolve to a different administrative State or LGA than the one selected.",
        "SENDER_GEOGRAPHY_MISMATCH",
      );
    }
    return resolved;
  }

  await Promise.all([
    assertSenderGeography(
      { stateId: input.pickupStateId, lgaId: input.pickupLgaId },
      pickupAdministrativeLocation,
      "Pickup",
    ),
    assertSenderGeography(
      { stateId: input.destinationStateId, lgaId: input.destinationLgaId },
      destinationAdministrativeLocation,
      "Destination",
    ),
  ]);

  return {
    pickupZone,
    destinationZone,
    pickupAdministrativeLocation,
    destinationAdministrativeLocation,
    snapshot,
    expectedCanonicalSnapshotKey,
  };
}
