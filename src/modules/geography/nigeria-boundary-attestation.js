import { createHash } from "node:crypto";
import {
  classifyPointInValidatedServiceZoneBoundary,
  validateServiceZoneBoundary,
} from "./geojson-boundary.js";
import { buildNigeriaBoundaryIdentityMappingReport } from "./nigeria-boundary-identity-mapping.js";

const sha256 = value => createHash("sha256").update(value).digest("hex");
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};

function ringPositions(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.flatMap(polygon => polygon.flatMap(ring => ring));
}

function ringSegmentMidpoints(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.flatMap(polygon => polygon.flatMap(ring =>
    ring.slice(0, -1).map((point, index) => [
      (point[0] + ring[index + 1][0]) / 2,
      (point[1] + ring[index + 1][1]) / 2,
    ]),
  ));
}

export function nigeriaCanonicalGeographySnapshotDigest({ canonicalStates = [] }) {
  const states = canonicalStates.map(state => ({
    id: state.id,
    countryId: state.countryId,
    countryCode: state.country?.code ?? null,
    code: state.code,
    name: state.name,
    lgas: (state.lgas ?? []).map(lga => ({
      id: lga.id,
      stateId: lga.stateId,
      code: lga.code,
      name: lga.name,
    })).sort((a, b) => a.id.localeCompare(b.id)),
  })).sort((a, b) => a.id.localeCompare(b.id));
  return sha256(stable(states));
}

function geometrySnapshotDigest({ dataset, features, stateMappings, lgaMappings }) {
  const featureRows = features
    .filter(row => row.datasetId === dataset.id)
    .map(row => ({
      id: row.id, level: row.level, sourceFeatureId: row.sourceFeatureId,
      sourceCode: row.sourceCode, parentSourceCode: row.parentSourceCode,
      geometrySha256: row.geometrySha256,
    }))
    .sort((a, b) => a.level.localeCompare(b.level) || a.sourceFeatureId.localeCompare(b.sourceFeatureId));
  const mappingRows = [...stateMappings, ...lgaMappings]
    .filter(row => row.datasetId === dataset.id)
    .map(row => ({
      id: row.id, featureId: row.featureId, reviewStatus: row.reviewStatus,
      canonicalSnapshotKey: row.canonicalSnapshotKey, mappingMethod: row.mappingMethod,
      evidence: row.evidence, stateId: row.stateId, lgaId: row.lgaId,
      reviewedByUserId: row.reviewedByUserId,
      reviewedAt: row.reviewedAt?.toISOString?.() ?? row.reviewedAt ?? null,
    }))
    .sort((a, b) => a.featureId.localeCompare(b.featureId));
  return sha256(stable({
    dataset: {
      id: dataset.id, sourceKey: dataset.sourceKey, sourceVersion: dataset.sourceVersion,
      verificationRevision: dataset.verificationRevision ?? 0,
      sourceName: dataset.sourceName, sourceUrl: dataset.sourceUrl,
      license: dataset.license, attribution: dataset.attribution,
      retrievedAt: dataset.retrievedAt?.toISOString?.() ?? dataset.retrievedAt ?? null,
      manifest: dataset.manifest,
    },
    features: featureRows,
    mappings: mappingRows,
  }));
}

/**
 * Builds a review report for a single immutable GRID3 dataset release.
 * It does not approve mappings or mutate the database.
 */
export function buildNigeriaBoundaryAttestationReport({
  dataset, features = [], sourceFeatures = [], stateMappings = [], lgaMappings = [],
  canonicalStates = [], canonicalLgas = [], expectedCanonicalSnapshotKey,
  expected = { states: 37, lgas: 774 },
}) {
  const findings = [];
  if (!dataset) findings.push({ code: "DATASET_NOT_FOUND" });
  if (dataset && dataset.sourceKey !== "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES") {
    findings.push({ code: "DATASET_SOURCE_KEY_UNSUPPORTED", sourceKey: dataset.sourceKey });
  }
  if (dataset && (dataset.license !== "CC BY 4.0" || !dataset.attribution?.trim() ||
      !dataset.sourceName?.trim() || !dataset.retrievedAt || !dataset.sourceUrl)) {
    findings.push({ code: "DATASET_PROVENANCE_INCOMPLETE" });
  }
  const manifestFiles = dataset?.manifest?.files;
  const manifestVersion = manifestFiles?.states?.sha256 && manifestFiles?.lgas?.sha256
    ? `${manifestFiles.states.sha256}-${manifestFiles.lgas.sha256}`
    : null;
  if (dataset && (!manifestVersion || manifestVersion !== dataset.sourceVersion)) {
    findings.push({ code: "DATASET_MANIFEST_VERSION_MISMATCH" });
  }
  const rows = features.filter(row => row.datasetId === dataset?.id);
  if (!Array.isArray(sourceFeatures) || sourceFeatures.length !== expected.states + expected.lgas) {
    findings.push({ code: "SOURCE_RELEASE_FEATURE_SNAPSHOT_REQUIRED", expected: expected.states + expected.lgas, actual: Array.isArray(sourceFeatures) ? sourceFeatures.length : null });
  } else {
    const sourceByKey = new Map(sourceFeatures.map(row => [`${row.level}:${row.sourceFeatureId}`, row]));
    const storedKeys = new Set();
    for (const row of rows) {
      const key = `${row.level}:${row.sourceFeatureId}`;
      if (storedKeys.has(key)) findings.push({ code: "DUPLICATE_STORED_SOURCE_FEATURE", featureId: row.id, sourceFeatureId: row.sourceFeatureId, level: row.level });
      storedKeys.add(key);
      const source = sourceByKey.get(key);
      if (!source) {
        findings.push({ code: "STORED_FEATURE_NOT_IN_SOURCE_RELEASE", featureId: row.id, sourceFeatureId: row.sourceFeatureId, level: row.level });
        continue;
      }
      if (row.sourceName !== source.sourceName || row.sourceCode !== source.sourceCode ||
          row.parentSourceCode !== source.parentSourceCode ||
          row.geometrySha256 !== source.geometrySha256) {
        findings.push({ code: "STORED_FEATURE_DIFFERS_FROM_SOURCE_RELEASE", featureId: row.id, sourceFeatureId: row.sourceFeatureId, level: row.level });
      }
    }
    for (const [key, source] of sourceByKey) {
      if (!storedKeys.has(key)) findings.push({ code: "SOURCE_FEATURE_NOT_IMPORTED", level: source.level, sourceFeatureId: source.sourceFeatureId });
    }
  }
  const states = rows.filter(row => row.level === "STATE");
  const lgas = rows.filter(row => row.level === "LGA");
  const unsupportedFeatures = rows.filter(row => !["STATE", "LGA"].includes(row.level));
  if (unsupportedFeatures.length) findings.push({ code: "UNSUPPORTED_FEATURE_LEVELS", featureIds: unsupportedFeatures.map(row => row.id) });
  if (states.length !== expected.states) findings.push({ code: "STATE_FEATURE_COUNT_MISMATCH", expected: expected.states, actual: states.length });
  if (lgas.length !== expected.lgas) findings.push({ code: "LGA_FEATURE_COUNT_MISMATCH", expected: expected.lgas, actual: lgas.length });
  if (canonicalStates.length !== expected.states) findings.push({ code: "CANONICAL_STATE_COUNT_MISMATCH", expected: expected.states, actual: canonicalStates.length });
  if (canonicalLgas.length !== expected.lgas) findings.push({ code: "CANONICAL_LGA_COUNT_MISMATCH", expected: expected.lgas, actual: canonicalLgas.length });
  // Administrative identity integrity is independent of operational activation.
  // Service availability is enforced by service-zone configuration, not this attestation.

  const stateMappingReport = buildNigeriaBoundaryIdentityMappingReport({
    dataset, features: rows, stateMappings, lgaMappings, canonicalStates, canonicalLgas,
    expected, expectedCanonicalSnapshotKey,
  });
  for (const finding of stateMappingReport.findings) findings.push({ code: `IDENTITY_${finding.code}`, details: finding });

  const stateBySourceCode = new Map();
  for (const feature of states) {
    const entries = stateBySourceCode.get(feature.sourceCode) ?? [];
    entries.push(feature);
    stateBySourceCode.set(feature.sourceCode, entries);
  }
  const approvedStateByFeature = new Map(stateMappings
    .filter(row => row.datasetId === dataset?.id && row.reviewStatus === "APPROVED")
    .map(row => [row.featureId, row]));
  const approvedLgaMappings = new Map(lgaMappings
    .filter(row => row.datasetId === dataset?.id && row.reviewStatus === "APPROVED")
    .map(row => [row.featureId, row]));

  let geometryCount = 0;
  const validGeometryIds = new Set();
  for (const feature of rows) {
    const validation = validateServiceZoneBoundary(feature.geometry);
    if (!validation.valid) {
      findings.push({ code: "FEATURE_GEOMETRY_INVALID", featureId: feature.id, level: feature.level, issues: validation.issues.slice(0, 10) });
      continue;
    }
    geometryCount += 1;
    validGeometryIds.add(feature.id);
    const actualGeometryHash = sha256(stable(feature.geometry));
    if (feature.geometrySha256 !== actualGeometryHash) {
      findings.push({ code: "FEATURE_GEOMETRY_HASH_MISMATCH", featureId: feature.id });
    }
  }

  let lgaContainmentSamples = 0;
  for (const feature of lgas) {
    const parents = stateBySourceCode.get(feature.parentSourceCode) ?? [];
    if (parents.length !== 1) {
      findings.push({ code: "LGA_PARENT_SOURCE_AMBIGUOUS", featureId: feature.id, parentSourceCode: feature.parentSourceCode ?? null, matches: parents.length });
      continue;
    }
    const parentFeature = parents[0];
    if (!validGeometryIds.has(feature.id) || !validGeometryIds.has(parentFeature.id)) continue;
    const lgaMapping = approvedLgaMappings.get(feature.id);
    const stateMapping = approvedStateByFeature.get(parentFeature.id);
    if (!lgaMapping || !stateMapping || lgaMapping.stateId !== stateMapping.stateId) {
      findings.push({ code: "LGA_CANONICAL_PARENT_MAPPING_MISMATCH", featureId: feature.id, parentFeatureId: parentFeature.id });
      continue;
    }
    const points = [
      ...ringPositions(feature.geometry),
      ...ringSegmentMidpoints(feature.geometry),
    ];
    for (const point of points) {
      lgaContainmentSamples += 1;
      const classification = classifyPointInValidatedServiceZoneBoundary(parentFeature.geometry, point);
      if (classification !== "inside" && classification !== "boundary") {
        findings.push({ code: "LGA_GEOMETRY_OUTSIDE_PARENT_STATE", featureId: feature.id, parentFeatureId: parentFeature.id });
        break;
      }
    }
  }

  const canonicalStateById = new Map(canonicalStates.map(row => [row.id, row]));
  const canonicalLgaById = new Map(canonicalLgas.map(row => [row.id, row]));
  const stateMappingByFeature = new Map(stateMappings
    .filter(row => row.datasetId === dataset?.id)
    .map(row => [row.featureId, row]));
  const lgaMappingByFeature = new Map(lgaMappings
    .filter(row => row.datasetId === dataset?.id)
    .map(row => [row.featureId, row]));
  const reviewRows = rows.map(feature => {
    const stateMapping = feature.level === "STATE" ? stateMappingByFeature.get(feature.id) : null;
    const lgaMapping = feature.level === "LGA" ? lgaMappingByFeature.get(feature.id) : null;
    const mapping = stateMapping ?? lgaMapping;
    const canonicalState = canonicalStateById.get(stateMapping?.stateId ?? lgaMapping?.stateId);
    const canonicalLga = lgaMapping ? canonicalLgaById.get(lgaMapping.lgaId) : null;
    return {
      featureId: feature.id,
      level: feature.level,
      sourceFeatureId: feature.sourceFeatureId,
      sourceName: feature.sourceName,
      sourceCode: feature.sourceCode,
      parentSourceCode: feature.parentSourceCode,
      geometrySha256: feature.geometrySha256,
      reviewStatus: mapping?.reviewStatus ?? "MISSING",
      canonicalSnapshotKey: mapping?.canonicalSnapshotKey ?? null,
      mappingMethod: mapping?.mappingMethod ?? null,
      evidence: mapping?.evidence ?? null,
      reviewedByUserId: mapping?.reviewedByUserId ?? null,
      reviewedAt: mapping?.reviewedAt?.toISOString?.() ?? mapping?.reviewedAt ?? null,
      canonicalStateId: canonicalState?.id ?? null,
      canonicalStateCode: canonicalState?.code ?? null,
      canonicalStateName: canonicalState?.name ?? null,
      canonicalLgaId: canonicalLga?.id ?? null,
      canonicalLgaCode: canonicalLga?.code ?? null,
      canonicalLgaName: canonicalLga?.name ?? null,
    };
  }).sort((a, b) => a.level.localeCompare(b.level) || a.sourceFeatureId.localeCompare(b.sourceFeatureId));
  const datasetDigest = dataset
    ? geometrySnapshotDigest({ dataset, features: rows, stateMappings, lgaMappings })
    : null;
  const outcome = findings.length === 0 && geometryCount === rows.length
    ? "READY_FOR_HUMAN_ATTESTATION"
    : "REVIEW_REQUIRED";
  return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_ATTESTATION_REVIEW",
    generatedAt: new Date().toISOString(),
    outcome,
    dataset: dataset ? {
      id: dataset.id, sourceKey: dataset.sourceKey, sourceVersion: dataset.sourceVersion,
      currentVerificationStatus: dataset.verificationStatus ?? "LEGACY_UNATTESTED",
      verificationRevision: dataset.verificationRevision ?? 0,
      verifiedAt: dataset.verifiedAt?.toISOString?.() ?? dataset.verifiedAt ?? null,
      verifiedByUserId: dataset.verifiedByUserId ?? null,
      verificationReportSha256: dataset.verificationReportSha256 ?? null,
      verificationCanonicalSnapshotDigest: dataset.verificationCanonicalSnapshotDigest ?? null,
    } : null,
    canonicalSnapshotKey: expectedCanonicalSnapshotKey ?? null,
    counts: {
      stateFeatures: states.length, lgaFeatures: lgas.length,
      geometryValidated: geometryCount, lgaContainmentSamples,
      findings: findings.length,
    },
    datasetDigest,
    canonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates }),
    reviewRows,
    findings,
    scope: {
      readOnly: true,
      databaseMutationPerformed: false,
      identityMappingApprovalPerformed: false,
      datasetAttestationPerformed: false,
      individualGeometryTopologyValidated: true,
      lgaContainmentMethod: "All LGA ring vertices and segment midpoints are checked against the mapped parent State polygon. This is a containment screening check, not a formal proof that every edge is contained.",
      legalBoundaryStatus: "NOT_CERTIFIED",
      operationalServiceZonesModified: false,
    },
  };
}

export function nigeriaBoundaryAttestationReportDigest(report) {
  const { generatedAt, ...stableReport } = report;
  return sha256(stable(stableReport));
}
