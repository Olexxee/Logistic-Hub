import { createHash } from "node:crypto";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
const normalize = (value) => String(value ?? "").normalize("NFKC").trim().replace(/\\s+/g, " ").toLocaleLowerCase("en");

function addFinding(findings, severity, code, details = {}) {
  findings.push({ severity, code, ...details });
}

/**
 * Reconciles a persisted GRID3 dataset snapshot without writing to the database.
 * Geometry hashes intentionally use the same JSON.stringify representation as the importer.
 */
export function buildNigeriaBoundaryIntegrityReport({ dataset, features, expected = { states: 37, lgas: 774, fctAreaCouncils: 6 } }) {
  const findings = [];
  if (!dataset) {
    return {
      reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_INTEGRITY",
      outcome: "FAILED",
      scope: { databaseMutationPerformed: false, canonicalRecordsModified: false, serviceZonesModified: false },
      counts: { states: 0, lgas: 0, total: 0 },
      findings: [{ severity: "ERROR", code: "DATASET_NOT_FOUND" }],
    };
  }

  const rows = Array.isArray(features) ? features : [];
  const states = rows.filter((row) => row.level === "STATE");
  const lgas = rows.filter((row) => row.level === "LGA");
  const sourceVersion = [dataset.manifest?.files?.states?.sha256, dataset.manifest?.files?.lgas?.sha256].join("-");
  if (!dataset.sourceKey || dataset.sourceKey !== "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES") addFinding(findings, "ERROR", "UNEXPECTED_SOURCE_KEY", { actual: dataset.sourceKey ?? null });
  if (!dataset.sourceVersion || dataset.sourceVersion !== sourceVersion) addFinding(findings, "ERROR", "DATASET_VERSION_MANIFEST_MISMATCH", { actual: dataset.sourceVersion ?? null, expected: sourceVersion });
  if (dataset.license !== "CC BY 4.0" || !dataset.attribution || !dataset.retrievedAt) addFinding(findings, "ERROR", "DATASET_PROVENANCE_INCOMPLETE");

  if (states.length !== expected.states) addFinding(findings, "ERROR", "STATE_COUNT_MISMATCH", { expected: expected.states, actual: states.length });
  if (lgas.length !== expected.lgas) addFinding(findings, "ERROR", "LGA_COUNT_MISMATCH", { expected: expected.lgas, actual: lgas.length });

  const ids = new Map();
  const stateCodes = new Map();
  const lgaCodes = new Map();
  let geometryHashMatches = 0;
  let missingGeometryHashes = 0;
  for (const feature of rows) {
    if (feature.datasetId !== dataset.id) addFinding(findings, "ERROR", "FEATURE_DATASET_MISMATCH", { featureId: feature.id, actualDatasetId: feature.datasetId });
    const identity = `${feature.level}:${feature.sourceFeatureId}`;
    ids.set(identity, (ids.get(identity) ?? 0) + 1);
    if (!feature.sourceFeatureId) addFinding(findings, "ERROR", "SOURCE_FEATURE_ID_MISSING", { featureId: feature.id });
    if (!feature.sourceCode) addFinding(findings, "ERROR", "SOURCE_CODE_MISSING", { featureId: feature.id, level: feature.level, sourceName: feature.sourceName });
    if (feature.level === "STATE" && feature.sourceCode) stateCodes.set(feature.sourceCode, (stateCodes.get(feature.sourceCode) ?? 0) + 1);
    if (feature.level === "LGA") {
      if (!feature.parentSourceCode) addFinding(findings, "ERROR", "PARENT_SOURCE_CODE_MISSING", { featureId: feature.id, sourceName: feature.sourceName });
      if (feature.sourceCode) lgaCodes.set(feature.sourceCode, (lgaCodes.get(feature.sourceCode) ?? 0) + 1);
    }
    if (!feature.geometry || typeof feature.geometry !== "object") {
      addFinding(findings, "ERROR", "GEOMETRY_MISSING", { featureId: feature.id });
    } else if (!feature.geometrySha256) {
      missingGeometryHashes += 1;
      addFinding(findings, "ERROR", "GEOMETRY_HASH_MISSING", { featureId: feature.id });
    } else if (sha256(stableStringify(feature.geometry)) === feature.geometrySha256) {
      geometryHashMatches += 1;
    } else {
      addFinding(findings, "ERROR", "GEOMETRY_HASH_MISMATCH", { featureId: feature.id, sourceFeatureId: feature.sourceFeatureId });
    }
  }
  for (const [identity, count] of ids) if (count > 1) addFinding(findings, "ERROR", "DUPLICATE_SOURCE_FEATURE_ID", { identity, count });
  for (const [code, count] of stateCodes) if (count > 1) addFinding(findings, "ERROR", "DUPLICATE_STATE_SOURCE_CODE", { code, count });
  for (const [code, count] of lgaCodes) if (count > 1) addFinding(findings, "WARNING", "REPEATED_LGA_SOURCE_CODE", { code, count });

  const fctAreaCouncils = lgas.filter((row) => ["fct", "fct abuja", "federal capital territory"].includes(normalize(row.parentSourceName))).length;
  if (fctAreaCouncils !== expected.fctAreaCouncils) addFinding(findings, "ERROR", "FCT_AREA_COUNCIL_COUNT_MISMATCH", { expected: expected.fctAreaCouncils, actual: fctAreaCouncils });

  const errors = findings.filter((finding) => finding.severity === "ERROR").length;
  return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_INTEGRITY",
    generatedAt: new Date().toISOString(),
    outcome: errors ? "REVIEW_REQUIRED" : "VERIFIED",
    dataset: {
      id: dataset.id,
      sourceKey: dataset.sourceKey,
      sourceVersion: dataset.sourceVersion,
      sourceName: dataset.sourceName,
      sourceUrl: dataset.sourceUrl,
      license: dataset.license,
      attribution: dataset.attribution,
      retrievedAt: dataset.retrievedAt,
    },
    counts: {
      states: states.length,
      lgas: lgas.length,
      total: rows.length,
      fctAreaCouncils,
      geometryHashMatches,
      missingGeometryHashes,
    },
    findings,
    scope: {
      readOnly: true,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      topologyValidated: false,
      hierarchySpatiallyValidated: false,
    },
  };
}
