import { ConflictError } from "../../shared/http/app-error.js";
import { resolveServiceZoneForAdministrativeLocation } from "../geography/service-zone-resolution.js";
import { prepareNigeriaAdministrativeBoundaries } from "../geography/nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { createGeographicIntelligenceService } from "../geography/geographic-intelligence.service.js";

/**
 * Resolves GPS coordinates to canonical State/LGA identities, then applies
 * passenger-ride availability at State service-zone level. LGA is retained
 * as a location identity and does not narrow service-zone coverage.
 */
export async function assessRideBookingLocations({ db, input, now, geographicIntelligence } = {}) {
  const snapshot = await db.findVerifiedNigeriaAdministrativeBoundarySnapshot();
  if (!snapshot) {
    throw new ConflictError("Verified administrative geography is unavailable for ride location validation.", "ADMIN_BOUNDARY_VERIFICATION_REQUIRED");
  }
  const expectedCanonicalSnapshotKey =
    `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const preparedAdministrativeBoundaries = prepareNigeriaAdministrativeBoundaries({
    ...snapshot,
    expectedCanonicalSnapshotKey,
  });
  if (preparedAdministrativeBoundaries.status !== "ready") {
    throw new ConflictError(
      "The verified administrative boundary dataset is not usable for ride location validation.",
      preparedAdministrativeBoundaries.reason ?? "ADMIN_BOUNDARY_RESOLUTION_UNAVAILABLE",
    );
  }

  const intelligence = geographicIntelligence ?? createGeographicIntelligenceService({ repository: db });
  const batch = await intelligence.resolveCoordinatesBatch({
    locations: [
      { key: "pickup", coordinates: input.pickup },
      { key: "destination", coordinates: input.destination },
    ],
    inputSource: "BOOKING_REQUEST",
    snapshot,
  });
  if (batch.status !== "RESOLVED") {
    const firstFailure = batch.failures?.[0] ?? batch;
    throw new ConflictError(
      "The ride coordinates could not be resolved to one verified Nigerian State and LGA.",
      firstFailure.code ?? "ADMIN_BOUNDARY_POINT_UNRESOLVED",
    );
  }

  const administrativeLocation = point => ({
    stateId: point.administrative.stateId,
    lgaId: point.administrative.lgaId,
    stateFeatureId: point.provenance.stateFeatureId,
    lgaFeatureId: point.provenance.lgaFeatureId,
  });
  const pickupAdministrativeLocation = administrativeLocation(batch.points.pickup);
  const destinationAdministrativeLocation = administrativeLocation(batch.points.destination);

  const zones = await db.findServiceableRideZones(now);
  const resolveZone = (location, coordinates, label) => {
    const result = resolveServiceZoneForAdministrativeLocation(zones, location, coordinates);
    if (result.status === "invalid-boundary") {
      throw new ConflictError("A legacy passenger-ride zone boundary is invalid and must be reconciled.", "SERVICE_ZONE_BOUNDARY_INVALID");
    }
    if (result.status === "ambiguous") {
      throw new ConflictError(`More than one active passenger-ride service zone is configured for the ${label} State.`, "STATE_SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      throw new ConflictError(`The ${label} State is outside active passenger-ride service coverage.`, "SERVICE_ZONE_NOT_FOUND");
    }
    return result.zone;
  };
  const pickupZone = resolveZone(pickupAdministrativeLocation, input.pickup, "Pickup");
  const destinationZone = resolveZone(destinationAdministrativeLocation, input.destination, "Destination");
  if (input.pickupServiceZoneId && input.pickupServiceZoneId !== pickupZone.id) {
    throw new ConflictError("The supplied pickup zone does not match the State resolved from the ride coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }
  if (input.destinationServiceZoneId && input.destinationServiceZoneId !== destinationZone.id) {
    throw new ConflictError("The supplied destination zone does not match the State resolved from the ride coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }

  return {
    pickupZone,
    destinationZone,
    pickupAdministrativeLocation,
    destinationAdministrativeLocation,
    snapshot,
    expectedCanonicalSnapshotKey,
  };
}
