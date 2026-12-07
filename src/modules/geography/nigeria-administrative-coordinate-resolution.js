import { createHash } from "node:crypto";
import { nigeriaCanonicalGeographySnapshotDigest } from "./nigeria-boundary-attestation.js";
import {
  classifyPointInValidatedServiceZoneBoundary,
  validateServiceZoneBoundary,
} from "./geojson-boundary.js";

const READY_STATUS = "VERIFIED";
const APPROVED = "APPROVED";
export const NIGERIA_PROVISIONAL_CROSSWALK_SHA256 = "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e";
export const NIGERIA_PROVISIONAL_SOURCE_VERSION = "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9";
const PROVISIONAL_MAPPING_METHOD = "PROVISIONAL_CROSSWALK_V1";
const PROVISIONAL_STATE_CODE_ALLOWLIST = new Set(["NG-OS"]);
const sha256 = value => createHash("sha256").update(value).digest("hex");
const stableStringify = value => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};

function invalid(status, reason) {
  return { status, reason };
}

function prepareVerifiedSnapshot({
  dataset, features, stateMappings, lgaMappings, canonicalStates, expectedCanonicalSnapshotKey,
}) {
  if (dataset.verificationStatus !== READY_STATUS ||
      !dataset.verifiedAt ||
      !dataset.verificationReportSha256) {
    return invalid("dataset-unverified", "DATASET_VERIFICATION_REQUIRED");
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
      if (!validIds.has(mapping.featureId) || mapping.reviewStatus !== APPROVED ||
          mapping.canonicalSnapshotKey !== expectedCanonicalSnapshotKey || !mapping.stateId ||
          (level === "LGA" && !mapping.lgaId) || byFeature.has(mapping.featureId)) return null;
      const target = level === "STATE" ? mapping.stateId : mapping.lgaId;
      if (canonicalTargets.has(target)) return null;
      canonicalTargets.add(target);
      byFeature.set(mapping.featureId, mapping);
    }
    return byFeature.size === validIds.size ? byFeature : null;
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
    if (!validateServiceZoneBoundary(feature.geometry).valid) return invalid("geometry-invalid", "STATE_BOUNDARY_INVALID");
    preparedStates.push({ featureId: feature.id, stateId: mapping.stateId, geometry: feature.geometry });
  }
  const preparedLgas = [];
  for (const feature of lgas) {
    const mapping = lgaByFeature.get(feature.id);
    const parents = stateBySourceCode.get(feature.parentSourceCode) ?? [];
    if (parents.length !== 1) return invalid("hierarchy-invalid", "LGA_PARENT_STATE_AMBIGUOUS");
    const parentMapping = stateByFeature.get(parents[0].id);
    if (!parentMapping || parentMapping.stateId !== mapping.stateId) return invalid("hierarchy-invalid", "LGA_PARENT_STATE_MISMATCH");
    if (!validateServiceZoneBoundary(feature.geometry).valid) return invalid("geometry-invalid", "LGA_BOUNDARY_INVALID");
    preparedLgas.push({ featureId: feature.id, stateId: mapping.stateId, lgaId: mapping.lgaId, geometry: feature.geometry });
  }
  return {
    status: "ready", operationalMode: "VERIFIED", datasetId: dataset.id,
    sourceVersion: dataset.sourceVersion, canonicalSnapshotKey: expectedCanonicalSnapshotKey,
    canonicalSnapshotDigest, states: preparedStates, lgas: preparedLgas,
  };
}

function reviewedMappingMatches({
  mapping, feature, level, dataset, canonicalState, canonicalTarget, parentFeature,
  expectedCanonicalSnapshotKey, canonicalSnapshotDigest,
}) {
  const evidence = mapping?.evidence;
  const decision = evidence?.decision;
  const review = decision?.decision;
  const source = decision?.source;
  const corroboratingSource = decision?.corroboratingSource;
  const publisherEvidence = Array.isArray(decision?.evidence) ? decision.evidence : [];
  const publishers = new Set(publisherEvidence
    .filter(item => item?.publisher?.trim() && item?.url?.trim() &&
      item?.evidenceType?.trim() && Array.isArray(item.supports) &&
      item.supports.length > 0 && item?.relevanceRationale?.trim())
    .map(item => item.publisher.trim().toLocaleLowerCase("en")));
  const requiredPublishers = level === "LGA" ? 2 : 1;
  const spatialStatus = decision?.spatialAssessment?.status;
  const reviewedAt = mapping?.reviewedAt;
  const evidenceReviewedAt = review?.reviewedAt;
  let timestampsMatch = false;
  if (reviewedAt instanceof Date && evidenceReviewedAt) {
    const parsed = new Date(evidenceReviewedAt);
    timestampsMatch = Number.isFinite(parsed.getTime()) &&
      parsed.toISOString() === reviewedAt.toISOString();
  }

  return mapping?.reviewStatus === APPROVED &&
    mapping.featureLevel === level &&
    mapping.mappingMethod === decision?.classification &&
    mapping.canonicalSnapshotKey === expectedCanonicalSnapshotKey &&
    evidence?.canonicalSnapshot?.key === expectedCanonicalSnapshotKey &&
    evidence?.canonicalSnapshot?.digest === canonicalSnapshotDigest &&
    evidence?.adjudicationSchemaVersion === 1 &&
    decision?.schemaVersion === 1 &&
    decision?.level === level &&
    mapping.stateId === canonicalState.id &&
    decision?.canonical?.stateId === canonicalState.id &&
    decision?.canonical?.stateName === (level === "STATE" ? canonicalTarget?.name : canonicalState.name) &&
    (level !== "LGA" || (
      mapping.lgaId === canonicalTarget?.id &&
      decision?.canonical?.lgaId === canonicalTarget?.id &&
      decision?.canonical?.lgaName === canonicalTarget?.name &&
      decision?.canonical?.parentStateId === canonicalState.id
    )) &&
    source?.datasetKey === dataset.sourceKey &&
    source?.featureId === feature?.sourceFeatureId &&
    source?.code === (feature?.sourceCode ?? "") &&
    source?.name === feature?.sourceName &&
    (level !== "LGA" || (
      source?.parentFeatureId === parentFeature?.sourceFeatureId &&
      source?.parentCode === (feature?.parentSourceCode ?? "") &&
      source?.parentName === (feature?.parentSourceName ?? "")
    )) &&
    Boolean(corroboratingSource?.datasetKey) &&
    corroboratingSource.datasetKey !== dataset.sourceKey &&
    Boolean(corroboratingSource?.featureId && corroboratingSource?.code && corroboratingSource?.name) &&
    Boolean(mapping.reviewedByUserId) &&
    timestampsMatch &&
    Boolean(review?.rationale?.trim()) &&
    review?.status === APPROVED &&
    review?.reviewerUserId === mapping.reviewedByUserId &&
    publishers.size >= requiredPublishers &&
    ["CONSISTENT", "MATERIAL_DIVERGENCE"].includes(spatialStatus) &&
    (spatialStatus !== "MATERIAL_DIVERGENCE" || Boolean(review?.spatialConflictDisposition));
}

function preparePendingDatasetScopedSnapshot({
  dataset, features, stateMappings, lgaMappings, canonicalStates,
  operationalScopes, expectedCanonicalSnapshotKey, canonicalSnapshotDigest,
}) {
  const enabledScopes = operationalScopes.filter(scope => scope.datasetId === dataset.id && scope.status === "ENABLED");
  if (!enabledScopes.length) return invalid("dataset-unverified", "DATASET_VERIFICATION_REQUIRED");
  if (dataset.verificationStatus !== "PENDING" || dataset.verifiedAt ||
      dataset.verificationReportSha256 || dataset.verificationCanonicalSnapshotDigest) {
    return invalid("provisional-dataset-state-invalid", "PROVISIONAL_DATASET_MUST_REMAIN_UNVERIFIED");
  }
  if (dataset.sourceKey !== "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES" ||
      dataset.sourceVersion !== NIGERIA_PROVISIONAL_SOURCE_VERSION) {
    return invalid("provisional-source-version-invalid", "PROVISIONAL_SOURCE_VERSION_UNSUPPORTED");
  }

  const stateById = new Map(canonicalStates.map(state => [state.id, state]));
  const selectedScopes = [];
  for (const scope of enabledScopes) {
    const state = stateById.get(scope.stateId);
    if (!state || !PROVISIONAL_STATE_CODE_ALLOWLIST.has(state.code) ||
        scope.crosswalkSha256 !== NIGERIA_PROVISIONAL_CROSSWALK_SHA256 ||
        scope.canonicalSnapshotDigest !== canonicalSnapshotDigest ||
        scope.expectedLgaCount !== 30) {
      return invalid("provisional-scope-invalid", "PROVISIONAL_OPERATIONAL_SCOPE_STALE_OR_UNSUPPORTED");
    }
    selectedScopes.push({ scope, state });
  }
  if (selectedScopes.length !== enabledScopes.length) {
    return invalid("provisional-scope-invalid", "PROVISIONAL_OPERATIONAL_SCOPE_INVALID");
  }

  const datasetFeatures = features.filter(row => row.datasetId === dataset.id);
  const allStateFeatures = datasetFeatures.filter(row => row.level === "STATE");
  const allLgaFeatures = datasetFeatures.filter(row => row.level === "LGA");
  const stateMapRows = stateMappings.filter(row => row.datasetId === dataset.id);
  const lgaMapRows = lgaMappings.filter(row => row.datasetId === dataset.id);
  const preparedStates = [];
  const preparedLgas = [];
  const usedStateFeatures = new Set();
  const usedLgaFeatures = new Set();
  const usedCanonicalLgas = new Set();
  const scopeModes = new Set();

  for (const { scope, state } of selectedScopes) {
    const stateMappingsForScope = stateMapRows.filter(mapping => mapping.stateId === state.id);
    if (stateMappingsForScope.length !== 1) {
      return invalid("provisional-state-mapping-invalid", "PROVISIONAL_STATE_MAPPING_INCOMPLETE");
    }
    const stateMapping = stateMappingsForScope[0];
    const stateFeature = allStateFeatures.find(feature => feature.id === stateMapping.featureId);
    if (!stateFeature || !stateFeature.sourceCode || stateMapping.stateId !== state.id ||
        stateFeature.validationStatus !== "STRUCTURE_VALIDATED" ||
        !validateServiceZoneBoundary(stateFeature.geometry).valid ||
        sha256(stableStringify(stateFeature.geometry)) !== stateFeature.geometrySha256) {
      return invalid("provisional-state-mapping-invalid", "PROVISIONAL_STATE_MAPPING_EVIDENCE_INVALID");
    }
    if (usedStateFeatures.has(stateFeature.id)) {
      return invalid("provisional-state-mapping-invalid", "PROVISIONAL_STATE_FEATURE_REUSED");
    }

    const lgaFeatures = allLgaFeatures.filter(feature => feature.parentSourceCode === stateFeature.sourceCode);
    if (lgaFeatures.length !== scope.expectedLgaCount) {
      return invalid("provisional-lga-coverage-incomplete", "PROVISIONAL_LGA_FEATURE_COUNT_MISMATCH");
    }
    const scopedLgaMappings = lgaMapRows.filter(mapping => mapping.stateId === state.id);
    if (scopedLgaMappings.length !== scope.expectedLgaCount) {
      return invalid("provisional-lga-mapping-incomplete", "PROVISIONAL_LGA_MAPPING_INCOMPLETE");
    }
    const lgaByFeature = new Map(scopedLgaMappings.map(mapping => [mapping.featureId, mapping]));
    if (lgaByFeature.size !== scope.expectedLgaCount) {
      return invalid("provisional-lga-mapping-incomplete", "PROVISIONAL_LGA_MAPPING_DUPLICATE");
    }

    const canonicalLgas = state.lgas ?? [];
    const canonicalLgaIds = new Set(canonicalLgas.map(lga => lga.id));
    if (canonicalLgaIds.size !== scope.expectedLgaCount) {
      return invalid("provisional-lga-coverage-incomplete", "PROVISIONAL_CANONICAL_LGA_COUNT_MISMATCH");
    }

    const mappingsForScope = [stateMapping, ...scopedLgaMappings];
    const pendingMode = mappingsForScope.every(mapping => mapping.reviewStatus === "PENDING");
    const reviewedMode = mappingsForScope.every(mapping => mapping.reviewStatus === APPROVED);
    if (!pendingMode && !reviewedMode) {
      return invalid("provisional-mapping-state-invalid", "PROVISIONAL_MAPPING_REVIEW_STATE_MIXED_OR_UNSUPPORTED");
    }
    const mappingMode = reviewedMode ? "REVIEWED" : "PROVISIONAL";
    scopeModes.add(mappingMode);

    if (pendingMode) {
      if (stateMapping.stateId !== state.id ||
          stateMapping.mappingMethod !== PROVISIONAL_MAPPING_METHOD ||
          stateMapping.canonicalSnapshotKey !== expectedCanonicalSnapshotKey ||
          stateMapping.evidence?.crosswalkSha256 !== scope.crosswalkSha256 ||
          stateMapping.evidence?.provisionalOperationalUse !== true) {
        return invalid("provisional-state-mapping-invalid", "PROVISIONAL_STATE_MAPPING_EVIDENCE_INVALID");
      }
    } else if (!reviewedMappingMatches({
      mapping: stateMapping, feature: stateFeature, level: "STATE", dataset,
      canonicalState: state, canonicalTarget: state,
      expectedCanonicalSnapshotKey, canonicalSnapshotDigest,
    })) {
      return invalid("reviewed-state-mapping-invalid", "REVIEWED_STATE_MAPPING_EVIDENCE_INVALID");
    }

    usedStateFeatures.add(stateFeature.id);
    preparedStates.push({ featureId: stateFeature.id, stateId: state.id, geometry: stateFeature.geometry });

    for (const feature of lgaFeatures) {
      const mapping = lgaByFeature.get(feature.id);
      const canonicalLga = canonicalLgas.find(lga => lga.id === mapping?.lgaId);
      if (!mapping || !canonicalLga || mapping.stateId !== state.id ||
          usedLgaFeatures.has(feature.id) || usedCanonicalLgas.has(mapping.lgaId) ||
          feature.validationStatus !== "STRUCTURE_VALIDATED" ||
          !validateServiceZoneBoundary(feature.geometry).valid ||
          sha256(stableStringify(feature.geometry)) !== feature.geometrySha256) {
        return invalid("provisional-lga-mapping-invalid", "PROVISIONAL_LGA_MAPPING_EVIDENCE_INVALID");
      }

      if (pendingMode) {
        if (mapping.reviewStatus !== "PENDING" ||
            mapping.mappingMethod !== PROVISIONAL_MAPPING_METHOD ||
            mapping.canonicalSnapshotKey !== expectedCanonicalSnapshotKey ||
            mapping.evidence?.crosswalkSha256 !== scope.crosswalkSha256 ||
            mapping.evidence?.provisionalOperationalUse !== true) {
          return invalid("provisional-lga-mapping-invalid", "PROVISIONAL_LGA_MAPPING_EVIDENCE_INVALID");
        }
      } else if (!reviewedMappingMatches({
        mapping, feature, level: "LGA", dataset,
        canonicalState: state, canonicalTarget: canonicalLga, parentFeature: stateFeature,
        expectedCanonicalSnapshotKey, canonicalSnapshotDigest,
      })) {
        return invalid("reviewed-lga-mapping-invalid", "REVIEWED_LGA_MAPPING_EVIDENCE_INVALID");
      }

      usedLgaFeatures.add(feature.id);
      usedCanonicalLgas.add(mapping.lgaId);
      preparedLgas.push({
        featureId: feature.id, stateId: state.id, lgaId: mapping.lgaId, geometry: feature.geometry,
      });
    }
  }

  if (scopeModes.size !== 1) {
    return invalid("provisional-mapping-state-invalid", "OPERATIONAL_SCOPES_MUST_USE_ONE_MAPPING_MODE");
  }
  const mappingMode = [...scopeModes][0];
  const operationalMode = mappingMode === "REVIEWED" ? "REVIEWED_SCOPED" : "PROVISIONAL_SCOPED";
  const scopeSummaries = selectedScopes.map(({ scope, state }) => ({
    id: scope.id, stateId: state.id, stateCode: state.code, stateName: state.name,
    expectedLgaCount: scope.expectedLgaCount, crosswalkSha256: scope.crosswalkSha256,
    mappingMode,
  }));

  return {
    status: "ready", operationalMode, datasetId: dataset.id,
    sourceVersion: dataset.sourceVersion, canonicalSnapshotKey: expectedCanonicalSnapshotKey,
    canonicalSnapshotDigest, states: preparedStates, lgas: preparedLgas,
    provisionalScopes: mappingMode === "PROVISIONAL" ? scopeSummaries : [],
    operationalScopes: scopeSummaries,
  };
}
/**
 * Builds an immutable resolver. Verified snapshots remain nationwide; pending
 * datasets are accepted only for explicitly enabled, hash-pinned State scopes with
 * either complete provisional evidence or complete approved review evidence.
 */
export function prepareNigeriaAdministrativeBoundaries({
  dataset, features = [], stateMappings = [], lgaMappings = [], canonicalStates = [],
  operationalScopes = [], expectedCanonicalSnapshotKey,
}) {
  if (!dataset?.id) return invalid("dataset-unavailable", "DATASET_NOT_FOUND");
  if (!expectedCanonicalSnapshotKey) return invalid("configuration-invalid", "CANONICAL_SNAPSHOT_KEY_REQUIRED");
  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  if (dataset.verificationStatus === READY_STATUS) {
    return prepareVerifiedSnapshot({
      dataset, features, stateMappings, lgaMappings, canonicalStates, expectedCanonicalSnapshotKey,
    });
  }
  if (dataset.verificationStatus === "PENDING") {
    return preparePendingDatasetScopedSnapshot({
      dataset, features, stateMappings, lgaMappings, canonicalStates, operationalScopes,
      expectedCanonicalSnapshotKey, canonicalSnapshotDigest,
    });
  }
  return invalid("dataset-unverified", "DATASET_VERIFICATION_REQUIRED");
}

/**
 * Resolve WGS84 coordinates to one unambiguous State/LGA identity.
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
      ? "ADMINISTRATIVE_BOUNDARY_OVERLAP" : "ADMINISTRATIVE_BOUNDARY_NOT_FOUND");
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
    operationalMode: prepared.operationalMode ?? "VERIFIED",
  };
}
