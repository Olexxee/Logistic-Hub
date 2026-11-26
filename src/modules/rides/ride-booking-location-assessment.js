import { ConflictError } from "../../shared/http/app-error.js";
import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint } from "../geography/service-zone-resolution.js";
import { serviceZoneBoundaryContainsValidated } from "../geography/geojson-boundary.js";
import { prepareNigeriaAdministrativeBoundaries } from "../geography/nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { createGeographicIntelligenceService } from "../geography/geographic-intelligence.service.js";

/**
 * Ride-specific location assessment. Canonical identity is resolved by SGRE;
 * PASSENGER_RIDE zone availability and zone/admin consistency remain ride
 * serviceability responsibilities.
 */
export async function assessRideBookingLocations({ db, input, now, geographicIntelligence } = {}) {
  const zones = await db.findServiceableRideZones(now);
  const preparedZones = prepareServiceZoneBoundaries(zones);
  function requireRideZone(result, label) {
    if (result.status === "invalid-boundary") {
      throw new ConflictError("An active passenger-ride zone has an invalid stored boundary.", "SERVICE_ZONE_BOUNDARY_INVALID");
    }
    if (result.status === "ambiguous") {
      throw new ConflictError(`The ${label} coordinate falls in more than one active passenger-ride service zone.`, "SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      throw new ConflictError(`The ${label} coordinate is outside active passenger-ride service coverage.`, "SERVICE_ZONE_NOT_FOUND");
    }
    return result.zone;
  }

  const pickupZone = requireRideZone(resolveServiceZoneForPoint(preparedZones, input.pickup), "Pickup");
  const destinationZone = requireRideZone(resolveServiceZoneForPoint(preparedZones, input.destination), "Destination");
  if (input.pickupServiceZoneId && input.pickupServiceZoneId !== pickupZone.id) {
    throw new ConflictError("The supplied pickup zone does not match the server-resolved ride coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }
  if (input.destinationServiceZoneId && input.destinationServiceZoneId !== destinationZone.id) {
    throw new ConflictError("The supplied destination zone does not match the server-resolved ride coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }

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
    inputSource: "MANUAL_COORDINATES",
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

  function assertZoneAdministrativeConsistency(zone, resolved, label) {
    if (zone.state?.id && zone.state.id !== resolved.stateId) {
      throw new ConflictError(`The ${label.toLowerCase()} ride zone belongs to a different administrative State than its coordinate.`, "SERVICE_ZONE_GEOGRAPHY_MISMATCH");
    }
    if (zone.lga?.id && zone.lga.id !== resolved.lgaId) {
      throw new ConflictError(`The ${label.toLowerCase()} ride zone is assigned to a different LGA than its coordinate.`, "SERVICE_ZONE_LGA_MISMATCH");
    }
    if (zone.lga?.id) {
      const canonicalLga = preparedAdministrativeBoundaries.lgas.find(item => item.lgaId === zone.lga.id);
      if (!canonicalLga || canonicalLga.stateId !== zone.state?.id ||
          !serviceZoneBoundaryContainsValidated(canonicalLga.geometry, zone.boundaryGeoJson)) {
        throw new ConflictError(
          `The ${label.toLowerCase()} passenger-ride zone is not fully contained by its verified canonical LGA boundary.`,
          "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH",
        );
      }
    }
  }
  assertZoneAdministrativeConsistency(pickupZone, pickupAdministrativeLocation, "Pickup");
  assertZoneAdministrativeConsistency(destinationZone, destinationAdministrativeLocation, "Destination");

  return {
    pickupZone,
    destinationZone,
    pickupAdministrativeLocation,
    destinationAdministrativeLocation,
    snapshot,
    expectedCanonicalSnapshotKey,
  };
}
