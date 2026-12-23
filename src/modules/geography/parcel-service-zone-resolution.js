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

/**
 * Revalidates persisted canonical endpoint identities against the active
 * administrative directory and current Parcel Delivery service configuration.
 * This path deliberately does not load or evaluate boundary polygons.
 */
export async function resolveParcelServiceZonesByAdministrativeIdentity(tx, {
  pickupStateId, pickupLgaId, destinationStateId, destinationLgaId,
  pickupZoneHint, destinationZoneHint, now = new Date(),
}) {
  const endpoints = [
    { stateId: pickupStateId, lgaId: pickupLgaId, zoneHint: pickupZoneHint, label: "pickup" },
    { stateId: destinationStateId, lgaId: destinationLgaId, zoneHint: destinationZoneHint, label: "destination" },
  ];
  if (endpoints.some(endpoint => !endpoint.stateId || !endpoint.lgaId)) {
    throw new ConflictError("Both canonical State/LGA endpoint pairs are required.", "BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE");
  }
  const canonicalLgas = await Promise.all(endpoints.map(endpoint =>
    tx.lGA.findFirst({
      where: {
        id: endpoint.lgaId,
        stateId: endpoint.stateId,
        state: { isActive: true, country: { isActive: true, code: "NG" } },
      },
      select: { id: true, stateId: true },
    })
  ));
  if (canonicalLgas.some((lga, index) => !lga || lga.stateId !== endpoints[index].stateId)) {
    throw new ConflictError("A persisted booking LGA no longer belongs to its active canonical State.", "BOOKING_ENDPOINT_GEOGRAPHY_INVALID");
  }

  const zones = await tx.serviceZone.findMany({
    where: { isActive: true, state: { isActive: true, country: { isActive: true, code: "NG" } } },
    select: {
      id: true, code: true, name: true, stateId: true, lgaId: true, coverageScope: true,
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
  const resolved = endpoints.map(endpoint => {
    const result = resolveServiceZoneForAdministrativeLocation(
      zones,
      { stateId: endpoint.stateId, lgaId: endpoint.lgaId },
      null,
      "PARCEL_DELIVERY",
    );
    if (result.status === "ambiguous") {
      throw new ConflictError(`More than one active Parcel Delivery zone covers the ${endpoint.label} LGA.`, "STATE_SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      throw new ConflictError(`The ${endpoint.label} LGA is no longer serviceable for Parcel Delivery.`, "SERVICE_ZONE_NOT_SERVICEABLE");
    }
    if (endpoint.zoneHint && endpoint.zoneHint !== result.zone.id) {
      throw new ConflictError(`The ${endpoint.label} booking zone no longer matches its canonical LGA service configuration.`, "SERVICE_ZONE_RESOLUTION_MISMATCH");
    }
    return result.zone;
  });

  return {
    pickupServiceZoneId: resolved[0].id,
    destinationServiceZoneId: resolved[1].id,
    administrativeLocationResolution: {
      resolutionMethod: "PERSISTED_CANONICAL_IDENTITY",
      confidence: "AUTHORITATIVE",
      operationalMode: "CANONICAL_DIRECTORY",
      pickup: { stateId: pickupStateId, lgaId: pickupLgaId },
      destination: { stateId: destinationStateId, lgaId: destinationLgaId },
    },
  };
}
