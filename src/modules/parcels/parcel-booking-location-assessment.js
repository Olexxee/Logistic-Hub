import { ConflictError, ValidationError } from "../../shared/http/app-error.js";
import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint } from "../geography/service-zone-resolution.js";
import {
  serviceZoneBoundaryContainsValidated,
  serviceZoneBoundaryContainedByUnionValidated,
} from "../geography/geojson-boundary.js";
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

  // Resolve canonical State/LGA first; only then evaluate eligible zone polygons.
  const serviceableZones = await db.findServiceableParcelZones(now);

  function requireResolvedZone(point, location, label) {
    const eligibleZones = serviceableZones.filter(zone => {
      if (zone.state?.id !== location.stateId) return false;
      if (zone.coverageScope === "SELECTED_LGAS") {
        return (zone.lgaAssociations ?? []).some(item =>
          item.stateId === location.stateId && item.lgaId === location.lgaId);
      }
      return zone.lga?.id ? zone.lga.id === location.lgaId : true;
    });
    const preparedZones = prepareServiceZoneBoundaries(eligibleZones);
    const result = resolveServiceZoneForPoint(preparedZones, point, location);
    if (result.status === "invalid-boundary") {
      throw new ConflictError("An eligible active parcel zone has an invalid stored boundary and must be corrected by an administrator.", "SERVICE_ZONE_BOUNDARY_INVALID");
    }
    if (result.status === "ambiguous") {
      throw new ConflictError(`The ${label} coordinate falls in more than one eligible active parcel service zone.`, "SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      // Diagnostic-only pass: an ineligible zone must never be selected, but
      // a sole polygon match can explain a canonical State/LGA mismatch.
      const diagnostic = resolveServiceZoneForPoint(
        prepareServiceZoneBoundaries(serviceableZones),
        point,
      );
      if (diagnostic.status === "resolved") {
        assertServiceZoneAdministrativeIdentity(diagnostic.zone, location, label);
      }
      throw new ConflictError(`The ${label} coordinate is outside active parcel service coverage.`, "SERVICE_ZONE_NOT_FOUND");
    }
    return result.zone;
  }

  const pickupZone = requireResolvedZone(input.pickup, pickupAdministrativeLocation, "Pickup");
  const destinationZone = requireResolvedZone(input.destination, destinationAdministrativeLocation, "Destination");
  if (input.pickupServiceZoneId && input.pickupServiceZoneId !== pickupZone.id) {
    throw new ConflictError("The supplied pickup zone no longer matches the server-resolved coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }
  if (input.destinationServiceZoneId && input.destinationServiceZoneId !== destinationZone.id) {
    throw new ConflictError("The supplied destination zone no longer matches the server-resolved coordinate.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }

  function assertLgaServiceZoneBoundary(zone, resolved, label) {
    if (zone.coverageScope === "SELECTED_LGAS") {
      const selectedLgaIds = (zone.lgaAssociations ?? [])
        .filter(item => item.stateId === resolved.stateId).map(item => item.lgaId);
      const canonicalLgas = selectedLgaIds.map(lgaId => preparedAdministrativeBoundaries.lgas.find(
        feature => feature.lgaId === lgaId && feature.stateId === resolved.stateId,
      ));
      if (!selectedLgaIds.includes(resolved.lgaId)) {
        throw new ConflictError(`The ${label.toLowerCase()} selected-LGA service zone does not include the canonical LGA resolved from its coordinates.`, "SERVICE_ZONE_LGA_MISMATCH");
      }
      if (canonicalLgas.length === 0 || canonicalLgas.some(item => !item)
        || !serviceZoneBoundaryContainedByUnionValidated(canonicalLgas.map(item => item.geometry), zone.boundaryGeoJson)) {
        throw new ConflictError(`The ${label.toLowerCase()} selected-LGA service-zone boundary extends beyond the union of its canonical LGA boundaries.`, "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH");
      }
      return;
    }
    if (!zone.lga?.id) return;
    const canonicalLga = preparedAdministrativeBoundaries.lgas.find(
      feature => feature.lgaId === zone.lga.id && feature.stateId === resolved.stateId,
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
    if (zone.coverageScope === "SELECTED_LGAS") {
      const includesLga = (zone.lgaAssociations ?? []).some(item =>
        item.stateId === resolved.stateId && item.lgaId === resolved.lgaId);
      if (!includesLga) {
        throw new ConflictError(`The ${label.toLowerCase()} parcel service zone does not cover the LGA resolved from its coordinates.`, "SERVICE_ZONE_LGA_MISMATCH");
      }
    } else if (zone.lga?.id && zone.lga.id !== resolved.lgaId) {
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
