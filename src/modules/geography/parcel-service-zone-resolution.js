import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint } from "./service-zone-resolution.js";
import {
  serviceZoneBoundaryContainsValidated,
  serviceZoneBoundaryContainedByUnionValidated,
} from "./geojson-boundary.js";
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
      availability: { some: activeParcelAvailability(now) },
    },
    select: { id: true },
  });
  if (zones.length !== requiredIds.length) {
    throw new ConflictError("Pickup and destination zones must both retain active parcel-delivery availability.", "PARCEL_SERVICE_UNAVAILABLE");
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

function assertZoneAdministrativeConsistency(zone, resolved, prepared, label) {
  if (zone.state?.id !== resolved.stateId) {
    throw new ConflictError("The " + label + " service zone belongs to a different administrative State than the coordinate.", "SERVICE_ZONE_GEOGRAPHY_MISMATCH");
  }
  if (zone.coverageScope === "SELECTED_LGAS") {
    const selectedLgaIds = (zone.lgaAssociations ?? [])
      .filter(item => item.stateId === resolved.stateId).map(item => item.lgaId);
    if (!selectedLgaIds.includes(resolved.lgaId)) {
      throw new ConflictError("The " + label + " service zone does not include the canonical LGA resolved from its coordinates.", "SERVICE_ZONE_LGA_MISMATCH");
    }
    const canonicalLgas = selectedLgaIds.map(lgaId =>
      prepared.lgas.find(item => item.lgaId === lgaId && item.stateId === resolved.stateId));
    if (canonicalLgas.some(item => !item)
      || !serviceZoneBoundaryContainedByUnionValidated(canonicalLgas.map(item => item.geometry), zone.boundaryGeoJson)) {
      throw new ConflictError(
        "The " + label + " selected-LGA parcel service-zone boundary is not fully contained by the union of its operational canonical LGA boundaries.",
        "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH",
      );
    }
    return;
  }
  if (zone.lga?.id && zone.lga.id !== resolved.lgaId) {
    throw new ConflictError("The " + label + " service zone is assigned to a different LGA than the coordinate.", "SERVICE_ZONE_LGA_MISMATCH");
  }
  if (zone.lga?.id) {
    const canonicalLga = prepared.lgas.find(item => item.lgaId === zone.lga.id);
    if (!canonicalLga || canonicalLga.stateId !== zone.state.id
      || !serviceZoneBoundaryContainsValidated(canonicalLga.geometry, zone.boundaryGeoJson)) {
      throw new ConflictError("The " + label + " parcel service-zone boundary is not fully contained by its operational canonical LGA boundary.", "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH");
    }
  }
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
      availability: { some: activeParcelAvailability(now) },
    },
    select: {
      id: true, code: true, name: true, boundaryGeoJson: true, coverageScope: true,
      state: { select: { id: true, code: true, name: true } },
      lga: { select: { id: true, code: true, name: true } },
      lgaAssociations: { select: { lgaId: true, stateId: true } },
    },
  });

  const resolve = (coordinates, location, label) => {
    const eligibleZones = zones.filter(zone => {
      if (zone.state?.id !== location.stateId) return false;
      if (zone.coverageScope === "SELECTED_LGAS") {
        return (zone.lgaAssociations ?? []).some(item => item.stateId === location.stateId && item.lgaId === location.lgaId);
      }
      return zone.lga?.id ? zone.lga.id === location.lgaId : true;
    });
    const prepared = prepareServiceZoneBoundaries(eligibleZones);
    if (prepared.status !== "ready") {
      throw new ConflictError("A service-zone boundary is invalid. Route resolution is temporarily unavailable.", "SERVICE_ZONE_BOUNDARY_INVALID");
    }
    const result = resolveServiceZoneForPoint(prepared, coordinates, location);
    if (result.status === "ambiguous") {
      throw new ConflictError(`The ${label} coordinates match overlapping service zones. The route cannot be priced safely.`, "SERVICE_ZONE_AMBIGUOUS");
    }
    if (result.status !== "resolved") {
      // Do not use an administratively ineligible polygon to select a zone.
      // If it is the sole polygon match, retain a precise mismatch diagnosis.
      const diagnostic = resolveServiceZoneForPoint(prepareServiceZoneBoundaries(zones), coordinates);
      if (diagnostic.status === "resolved") {
        assertZoneAdministrativeConsistency(diagnostic.zone, location, administrative, label === "pickup" ? "Pickup" : "Destination");
      }
      throw new ConflictError(`The ${label} coordinates are outside active parcel-delivery service zones.`, "SERVICE_ZONE_NOT_SERVICEABLE");
    }
    return result.zone;
  };

  const pickupZone = resolve(pickup, pickupAdministrative, "pickup");
  const destinationZone = resolve(destination, destinationAdministrative, "destination");
  if ((pickupZoneHint && pickupZoneHint !== pickupZone.id)
    || (destinationZoneHint && destinationZoneHint !== destinationZone.id)) {
    throw new ConflictError("The supplied service-zone hints do not match the zones resolved from the coordinates.", "SERVICE_ZONE_RESOLUTION_MISMATCH");
  }

  assertZoneAdministrativeConsistency(pickupZone, pickupAdministrative, administrative, "Pickup");
  assertZoneAdministrativeConsistency(destinationZone, destinationAdministrative, administrative, "Destination");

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
