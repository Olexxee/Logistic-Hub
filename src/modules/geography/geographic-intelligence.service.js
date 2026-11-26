import { randomUUID } from "node:crypto";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import {
  prepareNigeriaAdministrativeBoundaries,
  resolveNigeriaAdministrativePoint,
} from "./nigeria-administrative-coordinate-resolution.js";

const INPUT_SOURCES = new Set([
  "DEVICE_GPS",
  "SAVED_ADDRESS",
  "PLACE_SEARCH",
  "MAP_PIN",
  "MANUAL_COORDINATES",
]);

const EXPECTED_CANONICAL_SNAPSHOT_KEY =
  `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;

function failure(code, reason, details = {}) {
  return { status: "UNRESOLVED", code, reason, ...details };
}

function mapPreparationFailure(reason) {
  if (reason === "DATASET_NOT_FOUND" || reason === "DATASET_VERIFICATION_REQUIRED") {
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
  if (!repository?.findVerifiedNigeriaAdministrativeBoundarySnapshot) {
    throw new Error("A geographic intelligence repository is required.");
  }

  return {
    async resolveCoordinates({ coordinates, inputSource } = {}) {
      if (!INPUT_SOURCES.has(inputSource)) {
        return failure("INVALID_INPUT", "LOCATION_INPUT_SOURCE_INVALID");
      }

      const latitude = coordinates?.latitude;
      const longitude = coordinates?.longitude;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
          latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        return failure("INVALID_INPUT", "WGS84_COORDINATE_INVALID");
      }

      const snapshot = await repository.findVerifiedNigeriaAdministrativeBoundarySnapshot();
      if (!snapshot) {
        return failure("ADMIN_BOUNDARY_UNAVAILABLE", "VERIFIED_ADMINISTRATIVE_SNAPSHOT_NOT_FOUND");
      }

      const prepared = prepareNigeriaAdministrativeBoundaries({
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

      const resolved = resolveNigeriaAdministrativePoint(prepared, { latitude, longitude });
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
            latitude,
            longitude,
            crs: "EPSG:4326",
          },
          administrative: {
            countryCode: "NG",
            stateId: resolved.stateId,
            lgaId: resolved.lgaId,
            status: "VERIFIED",
          },
          provenance: {
            inputSource,
            datasetId: resolved.datasetId,
            datasetVersion: resolved.sourceVersion ?? null,
            verificationReportSha256: snapshot.dataset.verificationReportSha256,
            canonicalSnapshotKey: resolved.canonicalSnapshotKey,
            stateFeatureId: resolved.stateFeatureId,
            lgaFeatureId: resolved.lgaFeatureId,
            resolutionMethod: "VERIFIED_ADMINISTRATIVE_POLYGON_CONTAINMENT",
          },
          resolvedAt: clock().toISOString(),
        },
      };
    },
  };
}
