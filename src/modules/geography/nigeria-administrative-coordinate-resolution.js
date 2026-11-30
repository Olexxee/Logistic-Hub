import { createHash } from "node:crypto";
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


const PROVISIONAL_CROSSWALK_SHA256 = "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e";
const PROVISIONAL_SCOPE_VERSION = "OSUN_IFE_CENTRAL_OSOGBO_V1";
const PROVISIONAL_SCOPE = Object.freeze({
  stateCode: "NG-OS",
  stateSourceCode: "OS",
  stateSourceFeatureId: "1156",
  stateGeometrySha256: "01e5ac085fb8696edd2ca58a3760a2fc35ef91f346001e35dba17ead8cfad725",
  lgas: [
    { code: "NG030011", sourceCode: "30011", sourceFeatureId: "28583", name: "Ife Central", geometrySha256: "340348fdfcdc221fc8a74a43a6062b4b69cba67f761790ce17d04c28f6db55f0", intersectionOverUnion: 0.6550599966084658, sourceAreaCoverage: 0.7017872843549102 },
    { code: "NG030030", sourceCode: "30030", sourceFeatureId: "28654", name: "Osogbo", geometrySha256: "af43868efc6f84e8a3b004997f491c53dca8b9dba69f0caf559cae15b35ddb7c", intersectionOverUnion: 0.5285557435665762, sourceAreaCoverage: 0.5722125743575498 },
  ],
});

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
const geometrySha256 = geometry => createHash("sha256").update(stableStringify(geometry)).digest("hex");
const one = (rows, predicate) => {
  const matches = rows.filter(predicate);
  return matches.length === 1 ? matches[0] : null;
};

/**
 * Prepare the narrowly scoped provisional launch resolver.
 *
 * This is intentionally separate from the verified resolver: only the two
 * explicitly authorized Osun LGAs can resolve. All other provisional mappings
 * remain non-operational until a later, separately scoped release.
 */
export function prepareNigeriaProvisionalAdministrativeBoundaries({
  dataset,
  features = [],
  stateMappings = [],
  lgaMappings = [],
  canonicalStates = [],
  expectedCanonicalSnapshotKey,
}) {
  if (!dataset?.id) return invalid("dataset-unavailable", "DATASET_NOT_FOUND");
  if (dataset.sourceKey !== "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES" ||
      dataset.verificationStatus !== "PENDING" ||
      dataset.verifiedAt || dataset.verificationReportSha256) {
    return invalid("dataset-unavailable", "PROVISIONAL_DATASET_NOT_ELIGIBLE");
  }
  if (!expectedCanonicalSnapshotKey) {
    return invalid("configuration-invalid", "CANONICAL_SNAPSHOT_KEY_REQUIRED");
  }

  const manifest = dataset.manifest ?? {};
  const operational = manifest.provisionalOperational ?? {};
  const sourceVersion = `${manifest.files?.states?.sha256 ?? ""}-${manifest.files?.lgas?.sha256 ?? ""}`;
  if (!manifest.files?.states?.sha256 || !manifest.files?.lgas?.sha256 ||
      dataset.sourceVersion !== sourceVersion) {
    return invalid("dataset-stale", "PROVISIONAL_SOURCE_VERSION_MISMATCH");
  }
  if (operational.scopeVersion !== PROVISIONAL_SCOPE_VERSION ||
      operational.crosswalkSha256 !== PROVISIONAL_CROSSWALK_SHA256 ||
      operational.sourceVersion !== sourceVersion ||
      operational.canonicalSnapshotKey !== expectedCanonicalSnapshotKey ||
      operational.stateCode !== PROVISIONAL_SCOPE.stateCode ||
      JSON.stringify(operational.lgaCodes) !== JSON.stringify(PROVISIONAL_SCOPE.lgas.map(row => row.code))) {
    return invalid("configuration-invalid", "PROVISIONAL_OPERATIONAL_SCOPE_INVALID");
  }

  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  if (!operational.canonicalSnapshotDigest ||
      operational.canonicalSnapshotDigest !== canonicalSnapshotDigest) {
    return invalid("canonical-snapshot-stale", "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE");
  }

  const rows = features.filter(row => row.datasetId === dataset.id);
  const stateFeature = one(rows, row =>
    row.level === "STATE" &&
    row.sourceCode === PROVISIONAL_SCOPE.stateSourceCode &&
    row.sourceFeatureId === PROVISIONAL_SCOPE.stateSourceFeatureId
  );
  if (!stateFeature || stateFeature.sourceName !== "Osun" || stateFeature.validationStatus !== "STRUCTURE_VALIDATED" ||
      stateFeature.geometrySha256 !== PROVISIONAL_SCOPE.stateGeometrySha256 ||
      geometrySha256(stateFeature.geometry) !== stateFeature.geometrySha256 ||
      !validateServiceZoneBoundary(stateFeature.geometry).valid) {
    return invalid("geometry-invalid", "PROVISIONAL_STATE_FEATURE_INVALID");
  }

  const canonicalState = one(canonicalStates, row => row.code === PROVISIONAL_SCOPE.stateCode);
  if (!canonicalState || canonicalState.country?.code !== "NG" || canonicalState.name !== "Osun") {
    return invalid("mapping-unavailable", "PROVISIONAL_CANONICAL_STATE_NOT_FOUND");
  }
  const stateMapping = one(stateMappings.filter(row => row.datasetId === dataset.id), row =>
    row.featureId === stateFeature.id &&
    row.reviewStatus === "PENDING" &&
    row.stateId === canonicalState.id &&
    row.canonicalSnapshotKey === expectedCanonicalSnapshotKey &&
    row.mappingMethod === "PROVISIONAL_CROSSWALK_V1" &&
    row.evidence?.provisionalOperational === true &&
    row.evidence?.provisionalCrosswalkSha256 === PROVISIONAL_CROSSWALK_SHA256 &&
    row.evidence?.provisionalScopeVersion === PROVISIONAL_SCOPE_VERSION &&
    row.evidence?.candidateBasis === "LEGACY_NORMALIZED_STATE_NAME_MATCH" &&
    row.evidence?.canonicalSnapshotDigest === canonicalSnapshotDigest
  );
  if (!stateMapping) return invalid("mapping-unavailable", "PROVISIONAL_STATE_MAPPING_NOT_ELIGIBLE");

  const preparedLgas = [];
  for (const scope of PROVISIONAL_SCOPE.lgas) {
    const feature = one(rows, row =>
      row.level === "LGA" &&
      row.sourceCode === scope.sourceCode &&
      row.sourceFeatureId === scope.sourceFeatureId &&
      row.sourceName === scope.name &&
      row.parentSourceCode === PROVISIONAL_SCOPE.stateSourceCode
    );
    if (!feature || feature.validationStatus !== "STRUCTURE_VALIDATED" ||
        feature.geometrySha256 !== scope.geometrySha256 ||
        geometrySha256(feature.geometry) !== feature.geometrySha256 ||
        !validateServiceZoneBoundary(feature.geometry).valid) {
      return invalid("geometry-invalid", `PROVISIONAL_LGA_FEATURE_INVALID:${scope.code}`);
    }
    const canonicalLga = one(canonicalState.lgas ?? [], row => row.code === scope.code);
    if (!canonicalLga || canonicalLga.stateId !== canonicalState.id || canonicalLga.name !== scope.name) {
      return invalid("mapping-unavailable", `PROVISIONAL_CANONICAL_LGA_NOT_FOUND:${scope.code}`);
    }
    const mapping = one(lgaMappings.filter(row => row.datasetId === dataset.id), row =>
      row.featureId === feature.id &&
      row.reviewStatus === "PENDING" &&
      row.stateId === canonicalState.id &&
      row.lgaId === canonicalLga.id &&
      row.canonicalSnapshotKey === expectedCanonicalSnapshotKey &&
      row.mappingMethod === "PROVISIONAL_CROSSWALK_V1" &&
      row.evidence?.provisionalOperational === true &&
      row.evidence?.provisionalCrosswalkSha256 === PROVISIONAL_CROSSWALK_SHA256 &&
      row.evidence?.provisionalScopeVersion === PROVISIONAL_SCOPE_VERSION &&
      row.evidence?.spatialReviewPriority === "P2_MODERATE_IOU_EXACT_NAME" &&
      row.evidence?.reciprocalDifferentNameLead === false &&
      row.evidence?.candidateBasis === "LEGACY_NORMALIZED_PARENT_AND_LGA_NAME_MATCH" &&
      row.evidence?.intersectionOverUnion === scope.intersectionOverUnion &&
      row.evidence?.sourceAreaCoverage === scope.sourceAreaCoverage &&
      row.evidence?.canonicalSnapshotDigest === canonicalSnapshotDigest
    );
    if (!mapping) return invalid("mapping-unavailable", `PROVISIONAL_LGA_MAPPING_NOT_ELIGIBLE:${scope.code}`);
    preparedLgas.push({
      featureId: feature.id,
      stateId: canonicalState.id,
      lgaId: canonicalLga.id,
      geometry: feature.geometry,
    });
  }

  return {
    status: "ready",
    trustLevel: "PROVISIONAL",
    datasetId: dataset.id,
    sourceVersion: dataset.sourceVersion,
    canonicalSnapshotKey: expectedCanonicalSnapshotKey,
    canonicalSnapshotDigest,
    provisionalScope: {
      scopeVersion: PROVISIONAL_SCOPE_VERSION,
      stateCode: PROVISIONAL_SCOPE.stateCode,
      lgaCodes: PROVISIONAL_SCOPE.lgas.map(row => row.code),
    },
    states: [{ featureId: stateFeature.id, stateId: canonicalState.id, geometry: stateFeature.geometry }],
    lgas: preparedLgas,
  };
}
