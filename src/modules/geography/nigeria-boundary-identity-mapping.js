import { NIGERIA_CANONICAL_SNAPSHOT_DIGEST } from "./nigeria-canonical-snapshot-contract.js";
import { validateServiceZoneBoundary } from "./geojson-boundary.js";
const addFinding = (findings, severity, code, details = {}) => findings.push({ severity, code, ...details });
const byId = (rows) => new Map((Array.isArray(rows) ? rows : []).map((row) => [row.id, row]));
const countBy = (rows, key) => {
  const counts = new Map();
  for (const row of rows) counts.set(row[key], (counts.get(row[key]) ?? 0) + 1);
  return counts;
};

/**
 * Read-only validation of explicit GRID3-to-canonical identity mappings.
 * No source or canonical labels are used as identity keys.
 */
export function buildNigeriaBoundaryIdentityMappingReport({
  dataset, features = [], stateMappings = [], lgaMappings = [],
  canonicalStates = [], canonicalLgas = [],
  expected = { states: 37, lgas: 774 },
  expectedCanonicalSnapshotKey,
  expectedCanonicalSnapshotDigest,
  stateCode,
}) {
  const findings = [];
  if (!expectedCanonicalSnapshotKey) addFinding(findings, "ERROR", "CANONICAL_SNAPSHOT_KEY_REQUIRED");
  if (!dataset) {
    return {
      reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_IDENTITY_MAPPING",
      outcome: "FAILED",
      counts: { stateFeatures: 0, lgaFeatures: 0, approvedStateMappings: 0, approvedLgaMappings: 0 },
      findings: [{ severity: "ERROR", code: "DATASET_NOT_FOUND" }],
      scope: { readOnly: true, databaseMutationPerformed: false, canonicalRecordsModified: false, serviceZonesModified: false },
    };
  }

  const allRows = features.filter((feature) => feature.datasetId === dataset.id);
  const allStates = allRows.filter((feature) => feature.level === "STATE");
  const allLgas = allRows.filter((feature) => feature.level === "LGA");
  const allStateMappings = stateMappings;
  const allLgaMappings = lgaMappings;
  let rows = allRows;
  let states = allStates;
  let lgas = allLgas;
  let scopedStateId = null;
  let nationalIntegrityFindings = [];
  if (allStates.length !== expected.states || allLgas.length !== expected.lgas) {
    nationalIntegrityFindings.push({ severity: "ERROR", code: "NATIONAL_SOURCE_FEATURE_INVENTORY_MISMATCH", expected: { states: expected.states, lgas: expected.lgas }, actual: { states: allStates.length, lgas: allLgas.length } });
  }
  for (const [level, sourceRows] of [["STATE", allStates], ["LGA", allLgas]]) {
    for (const [field, label] of [["sourceFeatureId", "SOURCE_FEATURE_ID"], ["sourceCode", "SOURCE_CODE"]]) {
      for (const [value, count] of countBy(sourceRows, field)) {
        if (!value || count > 1) nationalIntegrityFindings.push({ severity: "ERROR", code: `NATIONAL_${level}_${label}_INVALID`, value: value ?? null, count });
      }
    }
    for (const feature of sourceRows) {
      if (!feature.geometrySha256) nationalIntegrityFindings.push({ severity: "ERROR", code: `NATIONAL_${level}_GEOMETRY_HASH_MISSING`, sourceFeatureId: feature.sourceFeatureId });
      if (feature.validationStatus !== "STRUCTURE_VALIDATED") nationalIntegrityFindings.push({ severity: "ERROR", code: `NATIONAL_${level}_GEOMETRY_NOT_STRUCTURALLY_VALIDATED`, sourceFeatureId: feature.sourceFeatureId, validationStatus: feature.validationStatus ?? null });
    }
  }
  for (const feature of allLgas) {
    const parents = allStates.filter(state => state.sourceCode === feature.parentSourceCode);
    if (parents.length !== 1) {
      nationalIntegrityFindings.push({ severity: "ERROR", code: "NATIONAL_LGA_PARENT_STATE_SOURCE_AMBIGUOUS", sourceFeatureId: feature.sourceFeatureId, parentSourceCode: feature.parentSourceCode ?? null, matches: parents.length });
    } else if (feature.parentSourceName && feature.parentSourceName !== parents[0].sourceName) {
      nationalIntegrityFindings.push({ severity: "ERROR", code: "NATIONAL_LGA_PARENT_STATE_NAME_MISMATCH", sourceFeatureId: feature.sourceFeatureId, parentSourceCode: feature.parentSourceCode });
    }
  }
  if (!stateCode) findings.push(...nationalIntegrityFindings);
  if (stateCode) {
    if (stateCode !== "NG-OS") addFinding(findings, "ERROR", "SCOPED_STATE_NOT_IN_ROLLOUT", { stateCode, allowedStateCode: "NG-OS" });
    const canonicalStateMatches = canonicalStates.filter(state => state.code === stateCode);
    if (canonicalStateMatches.length !== 1) addFinding(findings, "ERROR", "SCOPED_CANONICAL_STATE_NOT_UNIQUE", { stateCode, matches: canonicalStateMatches.length });
    scopedStateId = canonicalStateMatches[0]?.id ?? null;
    const scopedStateMappingRows = allStateMappings.filter(mapping => mapping.datasetId === dataset.id && mapping.stateId === scopedStateId);
    const scopedStateFeatureIds = new Set(scopedStateMappingRows.map(mapping => mapping.featureId));
    const sourceStateMatches = allStates.filter(feature => scopedStateFeatureIds.has(feature.id));
    if (sourceStateMatches.length !== 1) addFinding(findings, "ERROR", "SCOPED_SOURCE_STATE_NOT_UNIQUE", { stateCode, matches: sourceStateMatches.length });
    const sourceState = sourceStateMatches[0];
    rows = sourceState ? [sourceState, ...allLgas.filter(feature => feature.parentSourceCode === sourceState.sourceCode)] : [];
    states = rows.filter(feature => feature.level === "STATE");
    lgas = rows.filter(feature => feature.level === "LGA");
    stateMappings = scopedStateMappingRows;
    lgaMappings = lgaMappings.filter(mapping => lgas.some(feature => feature.id === mapping.featureId));
    canonicalStates = canonicalStateMatches;
    canonicalLgas = canonicalLgas.filter(lga => lga.stateId === scopedStateId);
    expected = { states: 1, lgas: 30 };
  }
  if (states.length !== expected.states) addFinding(findings, "ERROR", "STATE_FEATURE_COUNT_MISMATCH", { expected: expected.states, actual: states.length });
  if (lgas.length !== expected.lgas) addFinding(findings, "ERROR", "LGA_FEATURE_COUNT_MISMATCH", { expected: expected.lgas, actual: lgas.length });
  const geometryIssues = [];
  for (const feature of [...states, ...lgas]) {
    const geometryValidation = feature.geometry ? validateServiceZoneBoundary(feature.geometry) : { valid: false, errors: ["GEOMETRY_MISSING"] };
    if (!/^[a-f0-9]{64}$/.test(feature.geometrySha256 ?? "") ||
        feature.validationStatus !== "STRUCTURE_VALIDATED" || !geometryValidation.valid) {
      const issue = {
        level: feature.level,
        sourceFeatureId: feature.sourceFeatureId,
        geometrySha256Present: Boolean(feature.geometrySha256),
        validationStatus: feature.validationStatus ?? null,
        geometryErrors: geometryValidation.errors ?? [],
      };
      geometryIssues.push(issue);
      addFinding(findings, "ERROR", "SCOPED_SOURCE_GEOMETRY_REQUIRES_REVIEW", issue);
    }
  }
  if (expectedCanonicalSnapshotDigest && expectedCanonicalSnapshotDigest !== NIGERIA_CANONICAL_SNAPSHOT_DIGEST) addFinding(findings, "ERROR", "CANONICAL_SNAPSHOT_DIGEST_MISMATCH", { expected: NIGERIA_CANONICAL_SNAPSHOT_DIGEST, actual: expectedCanonicalSnapshotDigest });

  const stateFeaturesBySourceCode = new Map();
  const stateSourceIdentityCounts = countBy(states, "sourceFeatureId");
  const lgaSourceIdentityCounts = countBy(lgas, "sourceFeatureId");
  for (const [sourceFeatureId, count] of stateSourceIdentityCounts) if (count > 1) addFinding(findings, "ERROR", "DUPLICATE_STATE_SOURCE_IDENTITY", { sourceFeatureId, count });
  for (const [sourceFeatureId, count] of lgaSourceIdentityCounts) if (count > 1) addFinding(findings, "ERROR", "DUPLICATE_LGA_SOURCE_IDENTITY", { sourceFeatureId, count });
  for (const feature of states) {
    if (!feature.sourceCode) continue;
    const entries = stateFeaturesBySourceCode.get(feature.sourceCode) ?? [];
    entries.push(feature);
    stateFeaturesBySourceCode.set(feature.sourceCode, entries);
  }

  const stateMapRows = stateMappings.filter((mapping) => mapping.datasetId === dataset.id);
  const lgaMapRows = lgaMappings.filter((mapping) => mapping.datasetId === dataset.id);
  const stateByFeatureCounts = countBy(stateMapRows, "featureId");
  const lgaByFeatureCounts = countBy(lgaMapRows, "featureId");
  const stateByCanonicalCounts = countBy(stateMapRows, "stateId");
  const lgaByCanonicalCounts = countBy(lgaMapRows, "lgaId");
  for (const [featureId, count] of stateByFeatureCounts) if (count > 1) addFinding(findings, "ERROR", "DUPLICATE_STATE_FEATURE_MAPPING", { featureId, count });
  for (const [featureId, count] of lgaByFeatureCounts) if (count > 1) addFinding(findings, "ERROR", "DUPLICATE_LGA_FEATURE_MAPPING", { featureId, count });
  for (const [stateId, count] of stateByCanonicalCounts) if (count > 1) addFinding(findings, "ERROR", "CANONICAL_STATE_MAPPED_MORE_THAN_ONCE", { stateId, count });
  for (const [lgaId, count] of lgaByCanonicalCounts) if (count > 1) addFinding(findings, "ERROR", "CANONICAL_LGA_MAPPED_MORE_THAN_ONCE", { lgaId, count });

  const canonicalStateById = byId(canonicalStates);
  const canonicalLgaById = byId(canonicalLgas);
  const stateMappingByFeature = new Map();
  let approvedStateMappings = 0;
  let pendingStateMappings = 0;
  let rejectedStateMappings = 0;
  let approvedLgaMappings = 0;
  let pendingLgaMappings = 0;
  let rejectedLgaMappings = 0;

  for (const mapping of stateMapRows) {
    const feature = rows.find((row) => row.id === mapping.featureId);
    if (!feature || feature.level !== "STATE") addFinding(findings, "ERROR", "STATE_MAPPING_FEATURE_INVALID", { mappingId: mapping.id, featureId: mapping.featureId });
    if (!canonicalStateById.has(mapping.stateId)) addFinding(findings, "ERROR", "CANONICAL_STATE_NOT_IN_SNAPSHOT", { mappingId: mapping.id, stateId: mapping.stateId });
    if (mapping.feature && (mapping.feature.level !== "STATE" || mapping.feature.datasetId !== dataset.id)) addFinding(findings, "ERROR", "STATE_MAPPING_FEATURE_SCOPE_MISMATCH", { mappingId: mapping.id });
    if (mapping.reviewStatus === "APPROVED") {
      approvedStateMappings += 1;
      if (!mapping.reviewedByUserId || !mapping.reviewedAt) addFinding(findings, "ERROR", "APPROVED_STATE_MAPPING_MISSING_REVIEWER", { mappingId: mapping.id });
      if (!mapping.mappingMethod?.trim() || !mapping.evidence || typeof mapping.evidence !== "object" || Array.isArray(mapping.evidence) || Object.keys(mapping.evidence).length === 0) addFinding(findings, "ERROR", "APPROVED_STATE_MAPPING_MISSING_EVIDENCE", { mappingId: mapping.id });
      if (mapping.canonicalSnapshotKey !== expectedCanonicalSnapshotKey) addFinding(findings, "ERROR", "STATE_MAPPING_CANONICAL_SNAPSHOT_MISMATCH", { mappingId: mapping.id, actual: mapping.canonicalSnapshotKey, expected: expectedCanonicalSnapshotKey });
      if (mapping.evidence?.canonicalSnapshot?.key !== expectedCanonicalSnapshotKey || mapping.evidence?.canonicalSnapshot?.digest !== NIGERIA_CANONICAL_SNAPSHOT_DIGEST) addFinding(findings, "ERROR", "STATE_MAPPING_CANONICAL_SNAPSHOT_EVIDENCE_INVALID", { mappingId: mapping.id });
      if (feature) stateMappingByFeature.set(feature.id, mapping);
    } else if (mapping.reviewStatus === "PENDING") pendingStateMappings += 1;
    else if (mapping.reviewStatus === "REJECTED") rejectedStateMappings += 1;
    else addFinding(findings, "ERROR", "STATE_MAPPING_REVIEW_STATUS_INVALID", { mappingId: mapping.id, reviewStatus: mapping.reviewStatus });
  }

  for (const feature of states) {
    const count = stateByFeatureCounts.get(feature.id) ?? 0;
    if (count === 0) addFinding(findings, "ERROR", "STATE_MAPPING_MISSING", { featureId: feature.id, sourceFeatureId: feature.sourceFeatureId });
    else if (count !== 1) continue;
    else if (stateMappingByFeature.get(feature.id)?.reviewStatus !== "APPROVED") addFinding(findings, "ERROR", "STATE_MAPPING_NOT_APPROVED", { featureId: feature.id, reviewStatus: stateMapRows.find((row) => row.featureId === feature.id)?.reviewStatus ?? null });
  }

  for (const mapping of lgaMapRows) {
    const feature = rows.find((row) => row.id === mapping.featureId);
    if (!feature || feature.level !== "LGA") addFinding(findings, "ERROR", "LGA_MAPPING_FEATURE_INVALID", { mappingId: mapping.id, featureId: mapping.featureId });
    const canonicalLga = canonicalLgaById.get(mapping.lgaId);
    if (!canonicalLga || canonicalLga.stateId !== mapping.stateId) addFinding(findings, "ERROR", "CANONICAL_LGA_PARENT_STATE_MISMATCH", { mappingId: mapping.id, lgaId: mapping.lgaId, stateId: mapping.stateId });
    if (mapping.feature && (mapping.feature.level !== "LGA" || mapping.feature.datasetId !== dataset.id)) addFinding(findings, "ERROR", "LGA_MAPPING_FEATURE_SCOPE_MISMATCH", { mappingId: mapping.id });
    if (mapping.reviewStatus === "APPROVED") {
      approvedLgaMappings += 1;
      if (!mapping.reviewedByUserId || !mapping.reviewedAt) addFinding(findings, "ERROR", "APPROVED_LGA_MAPPING_MISSING_REVIEWER", { mappingId: mapping.id });
      if (!mapping.mappingMethod?.trim() || !mapping.evidence || typeof mapping.evidence !== "object" || Array.isArray(mapping.evidence) || Object.keys(mapping.evidence).length === 0) addFinding(findings, "ERROR", "APPROVED_LGA_MAPPING_MISSING_EVIDENCE", { mappingId: mapping.id });
      if (mapping.canonicalSnapshotKey !== expectedCanonicalSnapshotKey) addFinding(findings, "ERROR", "LGA_MAPPING_CANONICAL_SNAPSHOT_MISMATCH", { mappingId: mapping.id, actual: mapping.canonicalSnapshotKey, expected: expectedCanonicalSnapshotKey });
      if (mapping.evidence?.canonicalSnapshot?.key !== expectedCanonicalSnapshotKey || mapping.evidence?.canonicalSnapshot?.digest !== NIGERIA_CANONICAL_SNAPSHOT_DIGEST) addFinding(findings, "ERROR", "LGA_MAPPING_CANONICAL_SNAPSHOT_EVIDENCE_INVALID", { mappingId: mapping.id });
      if (feature) {
        const parents = stateFeaturesBySourceCode.get(feature.parentSourceCode) ?? [];
        if (parents.length !== 1) addFinding(findings, "ERROR", "LGA_PARENT_STATE_SOURCE_AMBIGUOUS", { mappingId: mapping.id, parentSourceCode: feature.parentSourceCode ?? null, matches: parents.length });
        else {
          const parentMapping = stateMappingByFeature.get(parents[0].id);
          if (!parentMapping || parentMapping.reviewStatus !== "APPROVED") addFinding(findings, "ERROR", "LGA_PARENT_STATE_MAPPING_NOT_APPROVED", { mappingId: mapping.id, parentFeatureId: parents[0].id });
          else if (parentMapping.stateId !== mapping.stateId) addFinding(findings, "ERROR", "LGA_CANONICAL_PARENT_STATE_MISMATCH", { mappingId: mapping.id, mappedStateId: mapping.stateId, parentMappedStateId: parentMapping.stateId });
        }
      }
    } else if (mapping.reviewStatus === "PENDING") pendingLgaMappings += 1;
    else if (mapping.reviewStatus === "REJECTED") rejectedLgaMappings += 1;
    else addFinding(findings, "ERROR", "LGA_MAPPING_REVIEW_STATUS_INVALID", { mappingId: mapping.id, reviewStatus: mapping.reviewStatus });
  }

  for (const feature of lgas) {
    const count = lgaByFeatureCounts.get(feature.id) ?? 0;
    if (count === 0) addFinding(findings, "ERROR", "LGA_MAPPING_MISSING", { featureId: feature.id, sourceFeatureId: feature.sourceFeatureId });
    else if (count !== 1) continue;
    else if (lgaMapRows.find((row) => row.featureId === feature.id)?.reviewStatus !== "APPROVED") addFinding(findings, "ERROR", "LGA_MAPPING_NOT_APPROVED", { featureId: feature.id, reviewStatus: lgaMapRows.find((row) => row.featureId === feature.id)?.reviewStatus ?? null });
  }

  const spatialReviewIssues = [...stateMapRows, ...lgaMapRows].flatMap(mapping => {
    const candidateEvidence = mapping.evidence?.sourceCandidateEvidence ?? mapping.evidence ?? {};
    const priority = candidateEvidence.spatialReviewPriority ?? null;
    const reciprocal = candidateEvidence.reciprocalDifferentNameLead === true;
    if (!priority && !reciprocal) return [];
    const feature = rows.find(row => row.id === mapping.featureId);
    return [{
      level: feature?.level ?? null,
      sourceFeatureId: feature?.sourceFeatureId ?? null,
      sourceName: feature?.sourceName ?? null,
      priority,
      reciprocalDifferentNameLead: reciprocal,
      exactNameCounterpartIoU: candidateEvidence.exactNameCounterpart?.iou ?? null,
      bestOverlapCandidateIoU: candidateEvidence.bestOverlapCandidate?.iou ?? null,
      reviewStatus: mapping.reviewStatus,
      interpretation: "Research priority only; not a confirmed identity error and not an approval.",
    }];
  });
  const nationalDatasetAttested = dataset.verificationStatus === "VERIFIED" &&
    Boolean(dataset.verifiedAt) &&
    Boolean(dataset.verifiedByUserId) &&
    Boolean(dataset.verificationReportSha256) &&
    dataset.verificationCanonicalSnapshotDigest === NIGERIA_CANONICAL_SNAPSHOT_DIGEST;
  const nationalDatasetOutcome = !stateCode && nationalDatasetAttested &&
    findings.length === 0 && nationalIntegrityFindings.length === 0 &&
    allStates.length === 37 && allLgas.length === 774 &&
    allStateMappings.filter(mapping => mapping.datasetId === dataset.id && mapping.reviewStatus === "APPROVED").length === 37 &&
    allLgaMappings.filter(mapping => mapping.datasetId === dataset.id && mapping.reviewStatus === "APPROVED").length === 774
      ? "VERIFIED" : "NATIONAL_DATASET_REVIEW_REQUIRED";
  const scopedPassed = findings.length === 0 && approvedStateMappings === expected.states && approvedLgaMappings === expected.lgas;
  const outcome = stateCode
    ? (scopedPassed ? "OSUN_SCOPE_VERIFIED" : "OSUN_REVIEW_REQUIRED")
    : (scopedPassed ? "VERIFIED" : "REVIEW_REQUIRED");
  return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_IDENTITY_MAPPING",
    generatedAt: new Date().toISOString(),
    outcome,
    dataset: { id: dataset.id, sourceKey: dataset.sourceKey, sourceVersion: dataset.sourceVersion },
    canonicalSnapshotKey: expectedCanonicalSnapshotKey ?? null,
    canonicalSnapshotDigest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
    scopedStateCode: stateCode ?? null,
    nationalDatasetOutcome,
    nationalIntegrityFindings,
    geometryIssues,
    spatialReviewIssues,
    counts: {
      stateFeatures: states.length, lgaFeatures: lgas.length,
      nationalStateFeatures: allStates.length, nationalLgaFeatures: allLgas.length,
      geometryIssues: geometryIssues.length, spatialReviewIssues: spatialReviewIssues.length,
      stateMappings: stateMapRows.length, lgaMappings: lgaMapRows.length,
      approvedStateMappings, pendingStateMappings, rejectedStateMappings,
      approvedLgaMappings, pendingLgaMappings, rejectedLgaMappings,
      missingStateMappings: states.filter((feature) => !stateByFeatureCounts.has(feature.id)).length,
      missingLgaMappings: lgas.filter((feature) => !lgaByFeatureCounts.has(feature.id)).length,
    },
    findings,
    scope: { readOnly: true, databaseMutationPerformed: false, canonicalRecordsModified: false, serviceZonesModified: false },
  };
}
