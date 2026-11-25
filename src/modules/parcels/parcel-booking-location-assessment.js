import { ConflictError, ValidationError } from "../../shared/http/app-error.js";
import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint } from "../geography/service-zone-resolution.js";
import { serviceZoneBoundaryContainsValidated } from "../geography/geojson-boundary.js";
import {
  prepareNigeriaAdministrativeBoundaries,
  resolveNigeriaAdministrativePoint,
} from "../geography/nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";

/**
 * Resolves both booking endpoints using the same authoritative checks used by
 * draft creation. This is intentionally read-only: it creates no booking,
 * quote, capacity reservation, or pricing promise.
 */
export async function assessParcelBookingLocations({ db, input, now }) {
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

  const snapshot = await db.findVerifiedNigeriaAdministrativeBoundarySnapshot();
  if (!snapshot) {
    throw new ConflictError(
      "Administrative boundary verification is not complete. Booking location validation is temporarily unavailable.",
      "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
    );
  }
  // Must match the canonical snapshot key used by the identity-mapping and
  // attestation workflows. Operational isActive flags are not identity keys.
  const expectedCanonicalSnapshotKey =
    `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const preparedAdministrativeBoundaries = prepareNigeriaAdministrativeBoundaries({
    ...snapshot,
    expectedCanonicalSnapshotKey,
  });
  if (preparedAdministrativeBoundaries.status !== "ready") {
    throw new ConflictError(
      "The verified administrative boundary dataset is not usable for booking location validation.",
      preparedAdministrativeBoundaries.reason ?? "ADMIN_BOUNDARY_RESOLUTION_UNAVAILABLE",
    );
  }

  const pickupAdministrativeResolution = resolveNigeriaAdministrativePoint(
    preparedAdministrativeBoundaries,
    input.pickup,
  );
  const destinationAdministrativeResolution = resolveNigeriaAdministrativePoint(
    preparedAdministrativeBoundaries,
    input.destination,
  );
  function requireAdministrativeResolution(result, label) {
    if (result.status !== "resolved") {
      throw new ConflictError(
        "The " + label.toLowerCase() + " coordinates could not be resolved to one verified Nigerian State and LGA.",
        result.reason ?? "ADMIN_BOUNDARY_POINT_UNRESOLVED",
      );
    }
    return result;
  }
  const pickupAdministrativeLocation = requireAdministrativeResolution(pickupAdministrativeResolution, "Pickup");
  const destinationAdministrativeLocation = requireAdministrativeResolution(destinationAdministrativeResolution, "Destination");

  function assertZoneAdministrativeConsistency(zone, resolved, label) {
    if (zone.state?.id && zone.state.id !== resolved.stateId) {
      throw new ConflictError("The " + label.toLowerCase() + " service zone belongs to a different administrative State than the coordinate.", "SERVICE_ZONE_GEOGRAPHY_MISMATCH");
    }
    if (zone.lga?.id && zone.lga.id !== resolved.lgaId) {
      throw new ConflictError("The " + label.toLowerCase() + " service zone is assigned to a different LGA than the coordinate.", "SERVICE_ZONE_LGA_MISMATCH");
    }
    if (zone.lga?.id) {
      const canonicalLga = preparedAdministrativeBoundaries.lgas.find(item => item.lgaId === zone.lga.id);
      if (!canonicalLga || canonicalLga.stateId !== zone.state?.id ||
          !serviceZoneBoundaryContainsValidated(canonicalLga.geometry, zone.boundaryGeoJson)) {
        throw new ConflictError(
          "The " + label.toLowerCase() + " parcel service-zone boundary is not fully contained by its verified canonical LGA boundary.",
          "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH",
        );
      }
    }
  }
  assertZoneAdministrativeConsistency(pickupZone, pickupAdministrativeLocation, "Pickup");
  assertZoneAdministrativeConsistency(destinationZone, destinationAdministrativeLocation, "Destination");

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
