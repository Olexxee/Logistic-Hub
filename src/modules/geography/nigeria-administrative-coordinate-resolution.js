import { nigeriaCanonicalGeographySnapshotDigest } from "./nigeria-boundary-attestation.js";
import {
  classifyPointInValidatedServiceZoneBoundary,
  validateServiceZoneBoundary,
} from "./geojson-boundary.js";

const READY_STATUS = "VERIFIED";
const APPROVED = "APPROVED";

function invalid(status, reason) {
  return { status, reason };
}

/**
 * Prepare an immutable administrative resolver from one fully verified dataset.
 * ServiceZone data is deliberately not accepted by this module.
 */
export function prepareNigeriaAdministrativeBoundaries({
  dataset,
  features = [],
  stateMappings = [],
  lgaMappings = [],
  canonicalStates = [],
  expectedCanonicalSnapshotKey,
}) {
  if (!dataset?.id) return invalid("dataset-unavailable", "DATASET_NOT_FOUND");
  if (dataset.verificationStatus !== READY_STATUS ||
      !dataset.verifiedAt ||
      !dataset.verificationReportSha256) {
    return invalid("dataset-unverified", "DATASET_VERIFICATION_REQUIRED");
  }
  if (!expectedCanonicalSnapshotKey) {
    return invalid("configuration-invalid", "CANONICAL_SNAPSHOT_KEY_REQUIRED");
  }
  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  if (!dataset.verificationCanonicalSnapshotDigest ||
      dataset.verificationCanonicalSnapshotDigest !== canonicalSnapshotDigest) {
    return invalid("canonical-snapshot-stale", "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE");
  }

  const datasetFeatures = features.filter(row => row.datasetId === dataset.id);
  const states = datasetFeatures.filter(row => row.level === "STATE");
  const lgas = datasetFeatures.filter(row => row.level === "LGA");
  const stateFeatureIds = new Set(states.map(row => row.id));
  const lgaFeatureIds = new Set(lgas.map(row => row.id));
  const stateMapRows = stateMappings.filter(row => row.datasetId === dataset.id);
  const lgaMapRows = lgaMappings.filter(row => row.datasetId === dataset.id);

  const uniqueApprovedMappings = (rows, validIds, level) => {
    const byFeature = new Map();
    const canonicalTargets = new Set();
    for (const mapping of rows) {
      if (!validIds.has(mapping.featureId) ||
          mapping.reviewStatus !== APPROVED ||
          mapping.canonicalSnapshotKey !== expectedCanonicalSnapshotKey ||
          !mapping.stateId ||
          (level === "LGA" && !mapping.lgaId) ||
          byFeature.has(mapping.featureId)) return null;
      const target = level === "STATE" ? mapping.stateId : mapping.lgaId;
      if (canonicalTargets.has(target)) return null;
      canonicalTargets.add(target);
      byFeature.set(mapping.featureId, mapping);
    }
    if (byFeature.size !== validIds.size) return null;
    return byFeature;
  };

  const stateByFeature = uniqueApprovedMappings(stateMapRows, stateFeatureIds, "STATE");
  const lgaByFeature = uniqueApprovedMappings(lgaMapRows, lgaFeatureIds, "LGA");
  if (!stateByFeature || !lgaByFeature || states.length === 0 || lgas.length === 0) {
    return invalid("mapping-unavailable", "APPROVED_IDENTITY_MAPPINGS_REQUIRED");
  }

  const stateBySourceCode = new Map();
  for (const feature of states) {
    if (!feature.sourceCode) return invalid("hierarchy-invalid", "STATE_SOURCE_CODE_MISSING");
    const rows = stateBySourceCode.get(feature.sourceCode) ?? [];
    rows.push(feature);
    stateBySourceCode.set(feature.sourceCode, rows);
  }

  const preparedStates = [];
  for (const feature of states) {
    const mapping = stateByFeature.get(feature.id);
    const validation = validateServiceZoneBoundary(feature.geometry);
    if (!validation.valid) return invalid("geometry-invalid", "STATE_BOUNDARY_INVALID");
    preparedStates.push({
      featureId: feature.id,
      stateId: mapping.stateId,
      geometry: feature.geometry,
    });
  }

  const preparedLgas = [];
  for (const feature of lgas) {
    const mapping = lgaByFeature.get(feature.id);
    const parents = stateBySourceCode.get(feature.parentSourceCode) ?? [];
    if (parents.length !== 1) return invalid("hierarchy-invalid", "LGA_PARENT_STATE_AMBIGUOUS");
    const parentMapping = stateByFeature.get(parents[0].id);
    if (!parentMapping || parentMapping.stateId !== mapping.stateId) {
      return invalid("hierarchy-invalid", "LGA_PARENT_STATE_MISMATCH");
    }
    const validation = validateServiceZoneBoundary(feature.geometry);
    if (!validation.valid) return invalid("geometry-invalid", "LGA_BOUNDARY_INVALID");
    preparedLgas.push({
      featureId: feature.id,
      stateId: mapping.stateId,
      lgaId: mapping.lgaId,
      geometry: feature.geometry,
    });
  }

  return {
    status: "ready",
    datasetId: dataset.id,
    sourceVersion: dataset.sourceVersion,
    canonicalSnapshotKey: expectedCanonicalSnapshotKey,
    canonicalSnapshotDigest,
    states: preparedStates,
    lgas: preparedLgas,
  };
}

/**
 * Resolve WGS84 coordinates to canonical State/LGA identities.
 * A point on a shared boundary is ambiguous; no feature ordering is trusted.
 */
export function resolveNigeriaAdministrativePoint(prepared, coordinates) {
  if (prepared?.status !== "ready") return prepared ?? invalid("dataset-unavailable", "BOUNDARIES_NOT_PREPARED");
  const longitude = coordinates?.longitude;
  const latitude = coordinates?.latitude;
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) ||
      longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    return invalid("invalid-coordinate", "WGS84_COORDINATE_INVALID");
  }
  const point = [longitude, latitude];
  const stateMatches = prepared.states.filter(row => {
    const result = classifyPointInValidatedServiceZoneBoundary(row.geometry, point);
    return result === "inside" || result === "boundary";
  });
  const lgaMatches = prepared.lgas.filter(row => {
    const result = classifyPointInValidatedServiceZoneBoundary(row.geometry, point);
    return result === "inside" || result === "boundary";
  });

  if (stateMatches.length !== 1 || lgaMatches.length !== 1) {
    return invalid("ambiguous", stateMatches.length > 1 || lgaMatches.length > 1
      ? "ADMINISTRATIVE_BOUNDARY_OVERLAP"
      : "ADMINISTRATIVE_BOUNDARY_NOT_FOUND");
  }
  if (stateMatches[0].stateId !== lgaMatches[0].stateId) {
    return invalid("hierarchy-invalid", "RESOLVED_LGA_STATE_CONTRADICTS_STATE_BOUNDARY");
  }
  return {
    status: "resolved",
    stateId: stateMatches[0].stateId,
    lgaId: lgaMatches[0].lgaId,
    stateFeatureId: stateMatches[0].featureId,
    lgaFeatureId: lgaMatches[0].featureId,
    datasetId: prepared.datasetId,
    sourceVersion: prepared.sourceVersion,
    canonicalSnapshotKey: prepared.canonicalSnapshotKey,
  };
}
