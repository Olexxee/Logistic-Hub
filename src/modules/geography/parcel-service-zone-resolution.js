import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint } from "./service-zone-resolution.js";
import { serviceZoneBoundaryContainsValidated } from "./geojson-boundary.js";
import {
  prepareNigeriaAdministrativeBoundaries,
  prepareNigeriaProvisionalAdministrativeBoundaries,
  resolveNigeriaAdministrativePoint,
} from "./nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { ConflictError } from "../../shared/http/app-error.js";
import { activeServiceAvailabilityWhere } from "./service-availability.js";

const activeParcelAvailability = now => activeServiceAvailabilityWhere(now, "PARCEL_DELIVERY");

export async function assertParcelServiceableZoneIds(tx, zoneIds, now = new Date()) {
  const requiredIds = [...new Set(zoneIds.filter(Boolean))];
  if (zoneIds.some(id => !id) || requiredIds.length === 0) {
    throw new ConflictError("Both pickup and destination service zones are required.", "PARCEL_SERVICE_ZONE_INVALID");
  }
  const zones = await tx.serviceZone.findMany({
    where: {
      id: { in: requiredIds },
      isActive: true,
      state: { isActive: true, country: { isActive: true } },
      availability: { some: activeParcelAvailability(now) },
    },
    select: { id: true },
  });
  if (zones.length !== requiredIds.length) {
    throw new ConflictError(
      "Pickup and destination zones must both retain active parcel-delivery availability.",
      "PARCEL_SERVICE_UNAVAILABLE",
    );
  }
  return requiredIds;
}

async function loadVerifiedAdministrativeSnapshot(tx) {
  const dataset = await tx.administrativeBoundaryDataset.findFirst({
    where: {
      sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      verificationStatus: "VERIFIED",
      verifiedAt: { not: null },
      verificationReportSha256: { not: null },
    },
    orderBy: [{ verifiedAt: "desc" }, { createdAt: "desc" }],
  });
  if (!dataset || dataset.verificationStatus !== "VERIFIED" || !dataset.verifiedAt || !dataset.verificationReportSha256) return null;
  const [features, stateMappings, lgaMappings, canonicalStates] = await Promise.all([
    tx.administrativeBoundaryFeature.findMany({
      where: { datasetId: dataset.id },
      select: { id: true, datasetId: true, level: true, sourceFeatureId: true, sourceCode: true, parentSourceCode: true, geometry: true },
    }),
    tx.administrativeBoundaryStateMapping.findMany({
      where: { datasetId: dataset.id },
      select: { id: true, datasetId: true, featureId: true, stateId: true, reviewStatus: true, canonicalSnapshotKey: true },
    }),
    tx.administrativeBoundaryLgaMapping.findMany({
      where: { datasetId: dataset.id },
      select: { id: true, datasetId: true, featureId: true, stateId: true, lgaId: true, reviewStatus: true, canonicalSnapshotKey: true },
    }),
    tx.state.findMany({
      where: { country: { code: "NG" } },
      select: {
        id: true, countryId: true, code: true, name: true, isActive: true,
        country: { select: { code: true } },
        lgas: { select: { id: true, stateId: true, code: true, name: true } },
      },
      orderBy: { id: "asc" },
    }),
  ]);
  return { dataset, features, stateMappings, lgaMappings, canonicalStates };
}

async function loadProvisionalAdministrativeSnapshot(tx) {
  const dataset = await tx.administrativeBoundaryDataset.findFirst({
    where: {
      sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      sourceVersion: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
      verificationStatus: "PENDING",
      verifiedAt: null,
      verificationReportSha256: null,
    },
    orderBy: [{ createdAt: "desc" }],
  });
  if (!dataset || dataset.verificationStatus !== "PENDING" || dataset.verifiedAt || dataset.verificationReportSha256 || !dataset.manifest?.provisionalOperational?.crosswalkSha256) return null;
  const [features, stateMappings, lgaMappings, canonicalStates] = await Promise.all([
    tx.administrativeBoundaryFeature.findMany({
      where: { datasetId: dataset.id },
      select: {
        id: true, datasetId: true, level: true, sourceFeatureId: true,
        sourceName: true, sourceCode: true, parentSourceCode: true,
        geometry: true, geometrySha256: true, validationStatus: true,
      },
    }),
    tx.administrativeBoundaryStateMapping.findMany({
      where: { datasetId: dataset.id },
      select: {
        id: true, datasetId: true, featureId: true, stateId: true,
        reviewStatus: true, canonicalSnapshotKey: true, mappingMethod: true, evidence: true,
      },
    }),
    tx.administrativeBoundaryLgaMapping.findMany({
      where: { datasetId: dataset.id },
      select: {
        id: true, datasetId: true, featureId: true, stateId: true, lgaId: true,
        reviewStatus: true, canonicalSnapshotKey: true, mappingMethod: true, evidence: true,
      },
    }),
    tx.state.findMany({
      where: { country: { code: "NG" } },
      select: {
        id: true, countryId: true, code: true, name: true, isActive: true,
        country: { select: { code: true } },
        lgas: { select: { id: true, stateId: true, code: true, name: true } },
      },
      orderBy: { id: "asc" },
    }),
  ]);
  return { dataset, features, stateMappings, lgaMappings, canonicalStates };
}

function requireAdministrativePoint(prepared, coordinates, label) {
  const result = resolveNigeriaAdministrativePoint(prepared, coordinates);
  if (result.status !== "resolved") {
    throw new ConflictError(
      "The " + label + " coordinates could not be resolved to one supported Nigerian State and LGA.",
      result.reason ?? "ADMIN_BOUNDARY_POINT_UNRESOLVED",
    );
  }
  return result;
}

function assertZoneAdministrativeConsistency(zone, resolved, prepared, label) {
  if (zone.state?.id !== resolved.stateId) {
    throw new ConflictError(
      "The " + label + " service zone belongs to a different administrative State than the coordinate.",
      "SERVICE_ZONE_GEOGRAPHY_MISMATCH",
    );
  }
  if (zone.lga?.id && zone.lga.id !== resolved.lgaId) {
    throw new ConflictError(
      "The " + label + " service zone is assigned to a different LGA than the coordinate.",
      "SERVICE_ZONE_LGA_MISMATCH",
    );
  }
  if (zone.lga?.id) {
    const canonicalLga = prepared.lgas.find(item => item.lgaId === zone.lga.id);
    if (!canonicalLga || canonicalLga.stateId !== zone.state.id
      || !serviceZoneBoundaryContainsValidated(canonicalLga.geometry, zone.boundaryGeoJson)) {
      throw new ConflictError(
        "The " + label + " parcel service-zone boundary is not fully contained by its mapped canonical LGA boundary.",
        "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH",
      );
    }
  }
}

export async function resolveParcelServiceZonesByCoordinates(tx, {
  pickup, destination, pickupZoneHint, destinationZoneHint, now = new Date(),
}) {
  const zones = await tx.serviceZone.findMany({
    where: {
      isActive: true,
      state: { isActive: true, country: { isActive: true, code: "NG" } },
      availability: { some: activeParcelAvailability(now) },
    },
    select: {
      id: true, code: true, name: true, boundaryGeoJson: true,
      state: { select: { id: true, code: true, name: true } },
      lga: { select: { id: true, code: true, name: true } },
    },
  });
  const prepared = prepareServiceZoneBoundaries(zones);
  if (prepared.status !== "ready") {
    throw new ConflictError(
      "A service-zone boundary is invalid. Route resolution is temporarily unavailable.",
      "SERVICE_ZONE_BOUNDARY_INVALID",
    );
  }
  const resolve = point => resolveServiceZoneForPoint(prepared, point);
  const pickupResult = resolve(pickup);
  const destinationResult = resolve(destination);

  for (const [label, result] of [["pickup", pickupResult], ["destination", destinationResult]]) {
    if (result.status === "ambiguous") {
      throw new ConflictError(
        `The ${label} coordinates match overlapping service zones. The route cannot be priced safely.`,
        "SERVICE_ZONE_AMBIGUOUS",
      );
    }
    if (result.status !== "resolved") {
      throw new ConflictError(
        `The ${label} coordinates are outside active parcel-delivery service zones.`,
        "SERVICE_ZONE_NOT_SERVICEABLE",
      );
    }
  }

  const pickupZone = pickupResult.zone;
  const destinationZone = destinationResult.zone;
  if ((pickupZoneHint && pickupZoneHint !== pickupZone.id)
    || (destinationZoneHint && destinationZoneHint !== destinationZone.id)) {
    throw new ConflictError(
      "The supplied service-zone hints do not match the zones resolved from the coordinates.",
      "SERVICE_ZONE_RESOLUTION_MISMATCH",
    );
  }

  const verifiedSnapshot = await loadVerifiedAdministrativeSnapshot(tx);
  const snapshot = verifiedSnapshot ?? await loadProvisionalAdministrativeSnapshot(tx);
  if (!snapshot) {
    throw new ConflictError(
      "No verified or explicitly scoped provisional administrative boundary snapshot is available for parcel quote validation.",
      "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
    );
  }
  const canonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const administrative = verifiedSnapshot
    ? prepareNigeriaAdministrativeBoundaries({
        ...snapshot,
        expectedCanonicalSnapshotKey: canonicalSnapshotKey,
      })
    : prepareNigeriaProvisionalAdministrativeBoundaries({
        ...snapshot,
        expectedCanonicalSnapshotKey: canonicalSnapshotKey,
      });
  if (administrative.status !== "ready") {
    throw new ConflictError(
      "The verified or explicitly scoped provisional administrative boundary dataset is not usable for parcel quote validation.",
      administrative.reason ?? "ADMIN_BOUNDARY_RESOLUTION_UNAVAILABLE",
    );
  }

  const pickupAdministrative = requireAdministrativePoint(administrative, pickup, "pickup");
  const destinationAdministrative = requireAdministrativePoint(administrative, destination, "destination");
  assertZoneAdministrativeConsistency(pickupZone, pickupAdministrative, administrative, "Pickup");
  assertZoneAdministrativeConsistency(destinationZone, destinationAdministrative, administrative, "Destination");

  return {
    pickupServiceZoneId: pickupZone.id,
    destinationServiceZoneId: destinationZone.id,
  };
}
