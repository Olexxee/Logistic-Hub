import { ConflictError, ValidationError } from "../../shared/http/app-error.js";
import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint } from "../geography/service-zone-resolution.js";
import { serviceZoneBoundaryContainsValidated } from "../geography/geojson-boundary.js";
import {
  prepareNigeriaAdministrativeBoundaries,
} from "../geography/nigeria-administrative-coordinate-resolution.js";
import {
  loadOsunProvisionalCrosswalkArtifacts,
  prepareOsunProvisionalAdministrativeBoundaries,
} from "../geography/nigeria-osun-provisional-operational-scope.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { createGeographicIntelligenceService } from "../geography/geographic-intelligence.service.js";

/**
 * Resolves both booking endpoints using the shared canonical geography engine
 * and parcel-specific active-zone checks. This is read-only: it creates no
 * booking, quote, capacity reservation, or pricing promise.
 */
export async function assessParcelBookingLocations({ db, input, now, geographicIntelligence } = {}) {
  const serviceableZones = await db.findServiceableParcelZones(now);
  const preparedZones = prepareServiceZoneBoundaries(serviceableZones);
  const pickupResolution = resolveServiceZoneForPoint(preparedZones, input.pickup);
  const destinationResolution = resolveServiceZoneForPoint(preparedZones, input.destination);

  function requireResolvedZone(result, label) {
    if (result.status === "invalid-boundary") {
      throw new ConflictError("An active parcel zone has an invalid stored boundary and must be corrected by an administrator.", "SERVICE_ZONE_BOUNDARY_INVALID");
    }
    if (result.status === "ambiguous") {
      throw new ConflictError(`The ${label} coordinate falls in more than one active parcel service zone.`, "SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      throw new ConflictError(`The ${label} coordinate is outside active parcel service coverage.`, "SERVICE_ZONE_NOT_FOUND");
    }
    return result.zone;
  }

  const pickupZone = requireResolvedZone(pickupResolution, "Pickup");
  const destinationZone = requireResolvedZone(destinationResolution, "Destination");
  if (input.pickupServiceZoneId && input.pickupServiceZoneId !== pickupZone.id) {
    throw new ConflictError("The supplied pickup zone no longer matches the server-resolved coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }
  if (input.destinationServiceZoneId && input.destinationServiceZoneId !== destinationZone.id) {
    throw new ConflictError("The supplied destination zone no longer matches the server-resolved coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }

  const verifiedSnapshot = await db.findVerifiedNigeriaAdministrativeBoundarySnapshot();
  const expectedCanonicalSnapshotKey =
    `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  let snapshot = verifiedSnapshot;
  let preparedAdministrativeBoundaries;
  if (verifiedSnapshot) {
    preparedAdministrativeBoundaries = prepareNigeriaAdministrativeBoundaries({
      ...verifiedSnapshot,
      expectedCanonicalSnapshotKey,
    });
  } else {
    snapshot = await db.findOsunProvisionalAdministrativeBoundarySnapshot?.();
    if (!snapshot) {
      throw new ConflictError(
        "Administrative boundary verification is not complete. Booking location validation is unavailable outside an accepted provisional scope.",
        "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
      );
    }
    try {
      const artifacts = await loadOsunProvisionalCrosswalkArtifacts();
      preparedAdministrativeBoundaries = prepareOsunProvisionalAdministrativeBoundaries({ ...snapshot, artifacts });
    } catch {
      preparedAdministrativeBoundaries = { status: "unavailable", reason: "OSUN_PROVISIONAL_CROSSWALK_ARTIFACTS_UNAVAILABLE" };
    }
  }
  if (preparedAdministrativeBoundaries.status !== "ready") {
    throw new ConflictError(
      "The available administrative boundary scope is not usable for booking location validation.",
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
    preparedAdministrativeBoundaries,
  });
  if (administrativeBatch.status !== "RESOLVED") {
    const firstFailure = administrativeBatch.failures?.[0] ?? administrativeBatch;
    throw new ConflictError(
      "The booking coordinates could not be resolved to one accepted Nigerian State and LGA boundary scope.",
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
      resolutionStatus: point.administrative.status,
      operationalScope: point.provenance.operationalScope ?? null,
    };
  }
  const pickupAdministrativeLocation = administrativeLocation(administrativeBatch.points.pickup);
  const destinationAdministrativeLocation = administrativeLocation(administrativeBatch.points.destination);

  function assertLgaServiceZoneBoundary(zone, resolved, label) {
    if (!zone.lga?.id) return;
    const canonicalLga = preparedAdministrativeBoundaries.lgas.find(
      feature => feature.lgaId === resolved.lgaId && feature.stateId === resolved.stateId,
    );
    if (!canonicalLga) {
      throw new ConflictError(
        `The canonical LGA boundary for the ${label.toLowerCase()} service zone is unavailable.`,
        "SERVICE_ZONE_LGA_BOUNDARY_UNAVAILABLE",
      );
    }
    if (!serviceZoneBoundaryContainsValidated(canonicalLga.geometry, zone.boundaryGeoJson)) {
      throw new ConflictError(
        `The ${label.toLowerCase()} LGA-specific parcel service zone extends beyond its canonical LGA boundary.`,
        "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH",
      );
    }
  }

  assertLgaServiceZoneBoundary(pickupZone, pickupAdministrativeLocation, "Pickup");
  assertLgaServiceZoneBoundary(destinationZone, destinationAdministrativeLocation, "Destination");

  function assertServiceZoneAdministrativeIdentity(zone, resolved, label) {
    if (zone.state?.id !== resolved.stateId) {
      throw new ConflictError(
        `The ${label.toLowerCase()} parcel service zone does not belong to the State resolved from its coordinates.`,
        "SERVICE_ZONE_GEOGRAPHY_MISMATCH",
      );
    }
    if (zone.lga?.id && zone.lga.id !== resolved.lgaId) {
      throw new ConflictError(
        `The ${label.toLowerCase()} parcel service zone does not belong to the LGA resolved from its coordinates.`,
        "SERVICE_ZONE_LGA_MISMATCH",
      );
    }
  }

  assertServiceZoneAdministrativeIdentity(pickupZone, pickupAdministrativeLocation, "Pickup");
  assertServiceZoneAdministrativeIdentity(destinationZone, destinationAdministrativeLocation, "Destination");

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
