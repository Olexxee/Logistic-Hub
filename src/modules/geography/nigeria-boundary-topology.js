import { validateServiceZoneBoundary } from "./geojson-boundary.js";

export const NIGERIA_BOUNDARY_TOPOLOGY_VALIDATOR_VERSION = "geojson-boundary/2.0.0";
const EXPECTED = { states: 37, lgas: 774 };

function classifyIssues(issues) {
  const limited = issues.some((issue) => issue.includes("validation complexity limit") || issue.includes("position safety limit") || issue.includes("segment candidate budget"));
  return {
    status: limited ? "UNVERIFIED" : "INVALID",
    code: limited ? "VALIDATION_COMPLEXITY_LIMIT" : "INVALID_GEOMETRY",
  };
}

/**
 * Read-only topology diagnostics for one persisted GRID3 dataset version.
 * Geometry is passed unchanged to the existing GEO-03/GEO-04 validator.
 */
export function buildNigeriaBoundaryTopologyReport({ dataset, features, expected = EXPECTED }) {
  if (!dataset) {
    return {
      reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_TOPOLOGY",
      validatorVersion: NIGERIA_BOUNDARY_TOPOLOGY_VALIDATOR_VERSION,
      outcome: "FAILED",
      counts: { states: 0, lgas: 0, total: 0, valid: 0, invalid: 0, unverified: 0 },
      findings: [{ severity: "ERROR", code: "DATASET_NOT_FOUND" }],
      features: [],
      scope: { readOnly: true, databaseMutationPerformed: false, sourceGeometryModified: false, canonicalRecordsModified: false, serviceZonesModified: false, topologyValidated: false },
    };
  }

  const rows = Array.isArray(features) ? features : [];
  const results = rows.map((feature) => {
    const validation = validateServiceZoneBoundary(feature.geometry);
    if (validation.valid) {
      return {
        featureId: feature.id,
        level: feature.level,
        sourceFeatureId: feature.sourceFeatureId,
        sourceName: feature.sourceName,
        sourceCode: feature.sourceCode ?? null,
        status: "VALID",
        findings: [],
      };
    }
    const classification = classifyIssues(validation.issues);
    return {
      featureId: feature.id,
      level: feature.level,
      sourceFeatureId: feature.sourceFeatureId,
      sourceName: feature.sourceName,
      sourceCode: feature.sourceCode ?? null,
      status: classification.status,
      findings: validation.issues.map((message) => ({
        severity: classification.status === "UNVERIFIED" ? "REVIEW" : "ERROR",
        code: classification.code,
        message,
      })),
    };
  });

  const states = rows.filter((feature) => feature.level === "STATE").length;
  const lgas = rows.filter((feature) => feature.level === "LGA").length;
  const valid = results.filter((feature) => feature.status === "VALID").length;
  const invalid = results.filter((feature) => feature.status === "INVALID").length;
  const unverified = results.filter((feature) => feature.status === "UNVERIFIED").length;
  const findings = results.flatMap((feature) => feature.findings.map((finding) => ({
    ...finding,
    level: feature.level,
    sourceFeatureId: feature.sourceFeatureId,
    sourceName: feature.sourceName,
  })));

  if (states !== expected.states) findings.push({ severity: "ERROR", code: "STATE_COUNT_MISMATCH", expected: expected.states, actual: states });
  if (lgas !== expected.lgas) findings.push({ severity: "ERROR", code: "LGA_COUNT_MISMATCH", expected: expected.lgas, actual: lgas });

  const topologyValidated = rows.length === expected.states + expected.lgas &&
    states === expected.states && lgas === expected.lgas && valid === rows.length &&
    invalid === 0 && unverified === 0;

  return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_TOPOLOGY",
    generatedAt: new Date().toISOString(),
    validatorVersion: NIGERIA_BOUNDARY_TOPOLOGY_VALIDATOR_VERSION,
    outcome: topologyValidated ? "VERIFIED" : "REVIEW_REQUIRED",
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
    counts: { states, lgas, total: rows.length, valid, invalid, unverified },
    findings,
    features: results,
    engine: {
      implementation: "src/modules/geography/geojson-boundary.js (shared GEO-03/GEO-04 implementation)",
      coordinateModel: "WGS84 longitude/latitude evaluated in planar XY coordinates",
      orientationTolerance: 1e-12,
      maxPositionsPerGeometry: 500000,
      maxSegmentCandidatesPerGeometry: 5000000,
      intersectionStrategy: "longitude-sorted sweep with bounding-box pruning",
      checks: ["Polygon/MultiPolygon structure", "finite WGS84 positions", "ring closure and minimum size", "adjacent duplicate positions", "non-zero ring area", "ring self-intersection", "hole containment and hole intersection", "MultiPolygon interior overlap and shared boundary segments; isolated point contacts are permitted"],
      limitations: [
        "Features exceeding the 500,000-position safety limit or 5,000,000 segment-candidate budget are UNVERIFIED, not valid.",
        "The shared validator uses planar longitude/latitude arithmetic; this report does not certify geodesic topology or antimeridian-crossing geometry.",
        "This is a deterministic diagnostic, not a legal-boundary certification.",
      ],
    },
    scope: {
      readOnly: true,
      databaseMutationPerformed: false,
      sourceGeometryModified: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      topologyValidated,
    },
  };
}
