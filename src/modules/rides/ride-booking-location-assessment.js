import { ConflictError, ValidationError } from "../../shared/http/app-error.js";
import { resolveServiceZoneForAdministrativeLocation } from "../geography/service-zone-resolution.js";
import { prepareNigeriaAdministrativeBoundaries } from "../geography/nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { createGeographicIntelligenceService } from "../geography/geographic-intelligence.service.js";

function hasAnyAdministrativeAssertion(input) {
  return [
    input.pickupStateId,
    input.pickupLgaId,
    input.destinationStateId,
    input.destinationLgaId,
  ].some(value => typeof value === "string" && value.trim().length > 0);
}

function assertCompleteAdministrativeAssertions(input) {
  for (const [stateField, lgaField, label] of [
    ["pickupStateId", "pickupLgaId", "Pickup"],
    ["destinationStateId", "destinationLgaId", "Destination"],
  ]) {
    if (!input[stateField] || !input[lgaField]) {
      throw new ValidationError(
        "Select both a State and an LGA for the " + label.toLowerCase() + " location.",
        [{ path: label.toLowerCase() + ".lgaId", message: "Both State and LGA are required." }],
      );
    }
  }
}

async function customerConfirmedAdministrativeLocations(db, input) {
  assertCompleteAdministrativeAssertions(input);
  const [pickupLga, destinationLga] = await Promise.all([
    db.findActiveLgaInState({ stateId: input.pickupStateId, lgaId: input.pickupLgaId }),
    db.findActiveLgaInState({ stateId: input.destinationStateId, lgaId: input.destinationLgaId }),
  ]);

  if (!pickupLga) {
    throw new ValidationError("The selected Pickup LGA does not belong to the selected active Nigerian State.", [
      { path: "pickup.lgaId", message: "Select an active LGA belonging to the selected State." },
    ]);
  }
  if (!destinationLga) {
    throw new ValidationError("The selected Destination LGA does not belong to the selected active Nigerian State.", [
      { path: "destination.lgaId", message: "Select an active LGA belonging to the selected State." },
    ]);
  }

  const location = (stateId, lga) => ({
    stateId,
    lgaId: lga.id,
    resolutionMethod: "CUSTOMER_CONFIRMED",
    confidence: "AUTHORITATIVE",
    requiresConfirmation: false,
    stateFeatureId: null,
    lgaFeatureId: null,
    datasetId: null,
    sourceVersion: null,
    canonicalSnapshotKey: null,
    operationalMode: "CANONICAL_DIRECTORY",
    crosswalkSha256: null,
    provisionalScopeIds: [],
  });

  return {
    pickup: location(input.pickupStateId, pickupLga),
    destination: location(input.destinationStateId, destinationLga),
  };
}

async function spatiallyInferredAdministrativeLocations({ db, input, geographicIntelligence }) {
  const snapshot = await db.findVerifiedNigeriaAdministrativeBoundarySnapshot();
  if (!snapshot) {
    throw new ConflictError(
      "Canonical State and LGA selections are required while spatial boundary inference is unavailable.",
      "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
    );
  }

  const expectedCanonicalSnapshotKey =
    `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const prepared = prepareNigeriaAdministrativeBoundaries({ ...snapshot, expectedCanonicalSnapshotKey });
  if (prepared.status !== "ready") {
    throw new ConflictError(
      "The operational administrative boundary snapshot is not usable for coordinate inference.",
      prepared.reason ?? "ADMIN_BOUNDARY_RESOLUTION_UNAVAILABLE",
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
    const failure = batch.failures?.[0] ?? batch;
    throw new ConflictError(
      "The ride coordinates could not be resolved to one operational Nigerian State and LGA.",
      failure.code ?? "ADMIN_BOUNDARY_POINT_UNRESOLVED",
    );
  }

  const toLocation = point => ({
    stateId: point.administrative.stateId,
    lgaId: point.administrative.lgaId,
    resolutionMethod: "VERIFIED_SPATIAL_INFERENCE",
    confidence: "INFERRED",
    requiresConfirmation: true,
    stateFeatureId: point.provenance.stateFeatureId,
    lgaFeatureId: point.provenance.lgaFeatureId,
    datasetId: point.provenance.datasetId,
    sourceVersion: point.provenance.datasetVersion,
    canonicalSnapshotKey: point.provenance.canonicalSnapshotKey,
    operationalMode: point.provenance.operationalMode ?? "VERIFIED",
    crosswalkSha256: point.provenance.crosswalkSha256 ?? null,
    provisionalScopeIds: point.provenance.provisionalScopeIds ?? [],
  });

  return {
    pickup: toLocation(batch.points.pickup),
    destination: toLocation(batch.points.destination),
    snapshot,
    expectedCanonicalSnapshotKey,
  };
}

function resolveRequiredRideZone(zones, location, label) {
  const result = resolveServiceZoneForAdministrativeLocation(
    zones,
    location,
    null,
    "PASSENGER_RIDE",
  );
  if (result.status === "ambiguous") {
    throw new ConflictError(
      `More than one active passenger-ride service zone is configured for the ${label} LGA.`,
      "STATE_SERVICE_ZONE_AMBIGUOUS",
    );
  }
  if (result.status !== "resolved") {
    throw new ConflictError(
      `The ${label} LGA is outside active passenger-ride service coverage.`,
      "SERVICE_ZONE_NOT_FOUND",
    );
  }
  return result.zone;
}

/**
 * Rechecks current exact-LGA Passenger Ride serviceability. This is shared by
 * draft creation and dispatch transitions so a State-wide region or driver
 * coverage preference cannot substitute for enabled service at either LGA.
 */
export async function assertRideBookingServiceability({
  db,
  pickupStateId,
  pickupLgaId,
  destinationStateId,
  destinationLgaId,
  expectedPickupServiceZoneId,
  expectedDestinationServiceZoneId,
  now,
} = {}) {
  if (!pickupStateId || !pickupLgaId || !destinationStateId || !destinationLgaId) {
    throw new ConflictError(
      "Canonical pickup and destination State/LGA identities are required for Passenger Ride serviceability.",
      "BOOKING_ADMINISTRATIVE_IDENTITY_REQUIRED",
    );
  }

  const zones = await db.findServiceableRideZones(now);
  const pickupZone = resolveRequiredRideZone(zones, { stateId: pickupStateId, lgaId: pickupLgaId }, "Pickup");
  const destinationZone = resolveRequiredRideZone(zones, { stateId: destinationStateId, lgaId: destinationLgaId }, "Destination");
  if ((expectedPickupServiceZoneId && expectedPickupServiceZoneId !== pickupZone.id)
    || (expectedDestinationServiceZoneId && expectedDestinationServiceZoneId !== destinationZone.id)) {
    throw new ConflictError(
      "The active Passenger Ride service-zone assignment changed after this ride draft was created.",
      "SERVICE_ZONE_RESOLUTION_MISMATCH",
    );
  }
  return { pickupZone, destinationZone };
}

/**
 * Resolves customer-confirmed canonical State/LGA identity independently of
 * coordinates. Coordinates remain mandatory for physical pickup and routing.
 * Polygon inference remains a compatibility path only when no administrative
 * identifiers are supplied by the caller.
 */
export async function assessRideBookingLocations({
  db,
  input,
  now,
  geographicIntelligence,
} = {}) {
  const hasAdministrativeAssertions = hasAnyAdministrativeAssertion(input);
  const inferred = hasAdministrativeAssertions
    ? null
    : await spatiallyInferredAdministrativeLocations({ db, input, geographicIntelligence });
  const confirmed = hasAdministrativeAssertions
    ? await customerConfirmedAdministrativeLocations(db, input)
    : null;

  const pickupAdministrativeLocation = confirmed?.pickup ?? inferred.pickup;
  const destinationAdministrativeLocation = confirmed?.destination ?? inferred.destination;
  const { pickupZone, destinationZone } = await assertRideBookingServiceability({
    db,
    pickupStateId: pickupAdministrativeLocation.stateId,
    pickupLgaId: pickupAdministrativeLocation.lgaId,
    destinationStateId: destinationAdministrativeLocation.stateId,
    destinationLgaId: destinationAdministrativeLocation.lgaId,
    now,
  });

  if (input.pickupServiceZoneId && input.pickupServiceZoneId !== pickupZone.id) {
    throw new ConflictError(
      "The supplied pickup zone does not match the canonical pickup State/LGA service zone.",
      "SERVICE_ZONE_RESOLUTION_MISMATCH",
    );
  }
  if (input.destinationServiceZoneId && input.destinationServiceZoneId !== destinationZone.id) {
    throw new ConflictError(
      "The supplied destination zone does not match the canonical destination State/LGA service zone.",
      "SERVICE_ZONE_RESOLUTION_MISMATCH",
    );
  }

  return {
    pickupZone,
    destinationZone,
    pickupAdministrativeLocation,
    destinationAdministrativeLocation,
    snapshot: inferred?.snapshot ?? null,
    expectedCanonicalSnapshotKey: inferred?.expectedCanonicalSnapshotKey ?? null,
  };
}
