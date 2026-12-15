import { resolveServiceZoneForAdministrativeLocation } from "./service-zone-resolution.js";
import {
  prepareNigeriaAdministrativeBoundaries,
  resolveNigeriaAdministrativePoint,
} from "./nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { ConflictError } from "../../shared/http/app-error.js";
import { activeServiceAvailabilityWhere } from "./service-availability.js";
import { loadOperationalNigeriaAdministrativeBoundarySnapshot } from "./nigeria-administrative-snapshot.repository.js";

const activeParcelAvailability = now => activeServiceAvailabilityWhere(now, "PARCEL_DELIVERY");

export async function assertParcelServiceableZoneIds(tx, zoneIds, now = new Date()) {
  const requiredIds = [...new Set(zoneIds.filter(Boolean))];
  if (zoneIds.some(id => !id) || requiredIds.length === 0) {
    throw new ConflictError("Both pickup and destination service zones are required.", "PARCEL_SERVICE_ZONE_INVALID");
  }
  const zones = await tx.serviceZone.findMany({
    where: {
      id: { in: requiredIds }, isActive: true,
      state: { isActive: true, country: { isActive: true } },
    },
    select: { id: true },
  });
  if (zones.length !== requiredIds.length) {
    throw new ConflictError("Pickup and destination State service regions must both remain active.", "PARCEL_SERVICE_ZONE_INACTIVE");
  }
  return requiredIds;
}

function requireAdministrativePoint(prepared, coordinates, label) {
  const result = resolveNigeriaAdministrativePoint(prepared, coordinates);
  if (result.status !== "resolved") {
    throw new ConflictError(
      "The " + label + " coordinates could not be resolved to one operational Nigerian State and LGA.",
      result.reason ?? "ADMIN_BOUNDARY_POINT_UNRESOLVED",
    );
  }
  return result;
}

export async function resolveParcelServiceZonesByCoordinates(tx, {
  pickup, destination, pickupZoneHint, destinationZoneHint, now = new Date(),
}) {
  const snapshot = await loadOperationalNigeriaAdministrativeBoundarySnapshot(tx);
  if (!snapshot) {
    throw new ConflictError(
      "Neither a verified administrative dataset nor an enabled provisional State scope is available. Parcel quote validation is temporarily unavailable.",
      "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
    );
  }
  const canonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const administrative = prepareNigeriaAdministrativeBoundaries({
    ...snapshot, expectedCanonicalSnapshotKey: canonicalSnapshotKey,
  });
  if (administrative.status !== "ready") {
    throw new ConflictError(
      "The operational administrative boundary snapshot is not usable for parcel quote validation.",
      administrative.reason ?? "ADMIN_BOUNDARY_RESOLUTION_UNAVAILABLE",
    );
  }
  const pickupAdministrative = requireAdministrativePoint(administrative, pickup, "pickup");
  const destinationAdministrative = requireAdministrativePoint(administrative, destination, "destination");

  const zones = await tx.serviceZone.findMany({
    where: {
      isActive: true,
      state: { isActive: true, country: { isActive: true, code: "NG" } },
    },
    select: {
      id: true, code: true, name: true, stateId: true, lgaId: true, coverageScope: true, boundaryGeoJson: true,
      availability: { where: activeParcelAvailability(now), select: { serviceType: true, isEnabled: true } },
      state: { select: { id: true, code: true, name: true } },
      lga: { select: { id: true } },
      lgaAssociations: {
        select: {
          stateId: true, lgaId: true,
          serviceAvailabilities: {
            where: activeParcelAvailability(now),
            select: { serviceType: true, isEnabled: true },
          },
        },
      },
    },
  });

  const resolve = (location, coordinates, label) => {
    const result = resolveServiceZoneForAdministrativeLocation(zones, location, coordinates, "PARCEL_DELIVERY");
    if (result.status === "invalid-boundary") {
      throw new ConflictError("A legacy service-zone boundary is invalid and must be reconciled before quote resolution.", "SERVICE_ZONE_BOUNDARY_INVALID");
    }
    if (result.status === "ambiguous") {
      throw new ConflictError(`More than one active service zone is configured for the ${label} State. Reconcile duplicate State zones before quoting.`, "STATE_SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      throw new ConflictError(`The ${label} State is outside active parcel-delivery service coverage.`, "SERVICE_ZONE_NOT_SERVICEABLE");
    }
    return result.zone;
  };

  const pickupZone = resolve(pickupAdministrative, pickup, "pickup");
  const destinationZone = resolve(destinationAdministrative, destination, "destination");
  if ((pickupZoneHint && pickupZoneHint !== pickupZone.id)
    || (destinationZoneHint && destinationZoneHint !== destinationZone.id)) {
    throw new ConflictError("The supplied service-zone hints do not match the zones resolved from the coordinates.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }


  return {
    pickupServiceZoneId: pickupZone.id,
    destinationServiceZoneId: destinationZone.id,
    administrativeLocationResolution: {
      datasetId: snapshot.dataset.id,
      sourceVersion: snapshot.dataset.sourceVersion,
      canonicalSnapshotKey,
      canonicalSnapshotDigest: administrative.canonicalSnapshotDigest ?? null,
      operationalMode: administrative.operationalMode ?? "VERIFIED",
      crosswalkSha256: administrative.provisionalScopes?.[0]?.crosswalkSha256 ?? null,
      provisionalScopeIds: administrative.provisionalScopes?.map(scope => scope.id) ?? [],
      pickup: {
        stateId: pickupAdministrative.stateId, lgaId: pickupAdministrative.lgaId,
        stateFeatureId: pickupAdministrative.stateFeatureId, lgaFeatureId: pickupAdministrative.lgaFeatureId,
      },
      destination: {
        stateId: destinationAdministrative.stateId, lgaId: destinationAdministrative.lgaId,
        stateFeatureId: destinationAdministrative.stateFeatureId, lgaFeatureId: destinationAdministrative.lgaFeatureId,
      },
    },
  };
}
