import { randomUUID } from "node:crypto";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import {
  prepareNigeriaAdministrativeBoundaries,
  prepareNigeriaProvisionalAdministrativeBoundaries,
  resolveNigeriaAdministrativePoint,
} from "./nigeria-administrative-coordinate-resolution.js";

const INPUT_SOURCES = new Set([
  "DEVICE_GPS",
  "SAVED_ADDRESS",
  "PLACE_SEARCH",
  "MAP_PIN",
  "MANUAL_COORDINATES",
  "BOOKING_REQUEST",
]);
const EXPECTED_CANONICAL_SNAPSHOT_KEY =
  `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;

function failure(code, reason, details = {}) {
  return { status: "UNRESOLVED", code, reason, ...details };
}

function mapPreparationFailure(reason) {
  if (reason === "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE") return "ADMIN_BOUNDARY_STALE";
  if (reason === "DATASET_NOT_FOUND" || reason === "DATASET_VERIFICATION_REQUIRED" || reason === "PROVISIONAL_DATASET_NOT_ELIGIBLE") {
    return "ADMIN_BOUNDARY_UNAVAILABLE";
  }
  if (reason === "APPROVED_IDENTITY_MAPPINGS_REQUIRED" ||
      reason === "CANONICAL_SNAPSHOT_KEY_REQUIRED" ||
      reason?.includes("MAPPING") ||
      reason?.includes("PARENT_STATE") ||
      reason?.includes("SOURCE_CODE_MISSING") ||
      reason?.includes("CONTRADICTS_STATE")) {
    return "ADMIN_MAPPING_UNVERIFIED";
  }
  if (reason?.includes("GEOMETRY") || reason?.includes("BOUNDARY_INVALID")) {
    return "ADMIN_GEOMETRY_INVALID";
  }
  return "ADMIN_BOUNDARY_UNAVAILABLE";
}

function validateLocation(location) {
  const latitude = location?.coordinates?.latitude;
  const longitude = location?.coordinates?.longitude;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return failure("INVALID_INPUT", "WGS84_COORDINATE_INVALID");
  }
  return null;
}

function resolvePreparedPoint({ prepared, snapshot, coordinates, inputSource, clock, idFactory }) {
  const resolved = resolveNigeriaAdministrativePoint(prepared, coordinates);
  if (resolved.status !== "resolved") {
    const code = resolved.reason === "ADMINISTRATIVE_BOUNDARY_OVERLAP"
      ? "ADMIN_LOCATION_AMBIGUOUS"
      : resolved.reason === "WGS84_COORDINATE_INVALID"
        ? "INVALID_INPUT"
        : "ADMIN_LOCATION_NOT_FOUND";
    return failure(code, resolved.reason ?? "ADMINISTRATIVE_POINT_UNRESOLVED", {
      datasetId: prepared.datasetId,
    });
  }

  return {
    status: "RESOLVED",
    point: {
      resolutionId: idFactory(),
      coordinates: {
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        crs: "EPSG:4326",
      },
      administrative: {
        countryCode: "NG",
        stateId: resolved.stateId,
        lgaId: resolved.lgaId,
        status: prepared.trustLevel === "PROVISIONAL" ? "PROVISIONAL" : "VERIFIED",
      },
      provenance: {
        inputSource,
        datasetId: resolved.datasetId,
        datasetVersion: resolved.sourceVersion ?? null,
        verificationReportSha256: snapshot.dataset.verificationReportSha256 ?? null,
        provisionalCrosswalkSha256: snapshot.dataset.manifest?.provisionalOperational?.crosswalkSha256 ?? null,
        trustLevel: prepared.trustLevel ?? "VERIFIED",
        canonicalSnapshotKey: resolved.canonicalSnapshotKey,
        stateFeatureId: resolved.stateFeatureId,
        lgaFeatureId: resolved.lgaFeatureId,
        resolutionMethod: prepared.trustLevel === "PROVISIONAL"
          ? "SCOPED_PROVISIONAL_ADMINISTRATIVE_POLYGON_CONTAINMENT"
          : "VERIFIED_ADMINISTRATIVE_POLYGON_CONTAINMENT",
      },
      resolvedAt: clock().toISOString(),
    },
  };
}

/**
 * Internal application service for resolving WGS84 points to verified
 * canonical Nigerian administrative identities. It deliberately knows
 * nothing about ServiceZone, hub, partner, route or pricing decisions.
 */
export function createGeographicIntelligenceService({
  repository,
  clock = () => new Date(),
  idFactory = randomUUID,
}) {
  if (!repository?.findVerifiedNigeriaAdministrativeBoundarySnapshot || !repository?.findProvisionalNigeriaAdministrativeBoundarySnapshot) {
    throw new Error("A geographic intelligence repository is required.");
  }

  async function resolveCoordinatesBatch({ locations, inputSource, snapshot: suppliedSnapshot } = {}) {
    if (!INPUT_SOURCES.has(inputSource)) {
      return failure("INVALID_INPUT", "LOCATION_INPUT_SOURCE_INVALID");
    }
    if (!Array.isArray(locations) || locations.length === 0 ||
        locations.some(location => typeof location?.key !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(location.key))) {
      return failure("INVALID_INPUT", "LOCATION_BATCH_INVALID");
    }
    const keys = locations.map(location => location.key);
    if (new Set(keys).size !== keys.length) {
      return failure("INVALID_INPUT", "LOCATION_BATCH_KEYS_MUST_BE_UNIQUE");
    }

    const invalidLocation = locations.map(location => ({
      key: location.key,
      result: validateLocation(location),
    })).find(item => item.result);
    if (invalidLocation) {
      return failure("INVALID_INPUT", invalidLocation.result.reason, { key: invalidLocation.key });
    }

    const firstSnapshot = suppliedSnapshot ?? await repository.findVerifiedNigeriaAdministrativeBoundarySnapshot();
    const verifiedSnapshot = firstSnapshot?.dataset?.verificationStatus === "VERIFIED" ? firstSnapshot : null;
    const snapshot = firstSnapshot ?? await repository.findProvisionalNigeriaAdministrativeBoundarySnapshot?.();
    if (!snapshot) {
      return failure("ADMIN_BOUNDARY_UNAVAILABLE", "VERIFIED_OR_SCOPED_PROVISIONAL_ADMINISTRATIVE_SNAPSHOT_NOT_FOUND");
    }

    const prepared = verifiedSnapshot
      ? prepareNigeriaAdministrativeBoundaries({
          ...snapshot,
          expectedCanonicalSnapshotKey: EXPECTED_CANONICAL_SNAPSHOT_KEY,
        })
      : prepareNigeriaProvisionalAdministrativeBoundaries({
          ...snapshot,
          expectedCanonicalSnapshotKey: EXPECTED_CANONICAL_SNAPSHOT_KEY,
        });
    if (prepared.status !== "ready") {
      return failure(
        mapPreparationFailure(prepared.reason),
        prepared.reason ?? "ADMIN_BOUNDARY_PREPARATION_FAILED",
        { datasetId: snapshot.dataset?.id ?? null },
      );
    }

    const points = {};
    const failures = [];
    for (const location of locations) {
      const result = resolvePreparedPoint({
        prepared,
        snapshot,
        coordinates: location.coordinates,
        inputSource,
        clock,
        idFactory,
      });
      if (result.status === "RESOLVED") points[location.key] = result.point;
      else failures.push({ key: location.key, code: result.code, reason: result.reason });
    }
    if (failures.length) {
      return { status: "UNRESOLVED", failures };
    }
    return { status: "RESOLVED", points };
  }

  return {
    resolveCoordinatesBatch,
    async resolveCoordinates({ coordinates, inputSource } = {}) {
      const result = await resolveCoordinatesBatch({
        locations: [{ key: "point", coordinates }],
        inputSource,
      });
      if (result.status !== "RESOLVED") {
        if (result.failures?.length) {
          const first = result.failures[0];
          return failure(first.code, first.reason, { key: first.key });
        }
        return result;
      }
      return { status: "RESOLVED", point: result.points.point };
    },
  };
}
