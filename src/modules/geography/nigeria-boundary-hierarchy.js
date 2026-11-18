import { validateServiceZoneBoundary } from "./geojson-boundary.js";

export const NIGERIA_BOUNDARY_HIERARCHY_VALIDATOR_VERSION = "grid3-hierarchy/1.0.0";
const DEFAULT_EXPECTED = { states: 37, lgas: 774 };
const EPSILON = 1e-12;
const MAX_SEGMENT_CANDIDATES = 5_000_000;

const polygonsOf = (geometry) => geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
const ringsOf = (geometry) => polygonsOf(geometry).flat();
const boundsOf = (geometry) => {
  const points = ringsOf(geometry).flat();
  return points.reduce((bounds, point) => ({
    minX: Math.min(bounds.minX, point[0]), minY: Math.min(bounds.minY, point[1]),
    maxX: Math.max(bounds.maxX, point[0]), maxY: Math.max(bounds.maxY, point[1]),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
};
const boundsOverlap = (a, b) => a.minX <= b.maxX + EPSILON && a.maxX + EPSILON >= b.minX &&
  a.minY <= b.maxY + EPSILON && a.maxY + EPSILON >= b.minY;

function pointOnSegment(point, a, b) {
  const cross = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
  return Math.abs(cross) <= EPSILON &&
    point[0] >= Math.min(a[0], b[0]) - EPSILON && point[0] <= Math.max(a[0], b[0]) + EPSILON &&
    point[1] >= Math.min(a[1], b[1]) - EPSILON && point[1] <= Math.max(a[1], b[1]) + EPSILON;
}

function buildRingIndex(ring) {
  return ring.slice(0, -1).map((a, index) => {
    const b = ring[index + 1];
    return { a, b, minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]), minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]) };
  }).sort((a, b) => a.minY - b.minY);
}

function classifyPoint(point, geometry, indexes, budget) {
  let inAnyPolygon = false;
  for (let p = 0; p < indexes.length; p += 1) {
    const ringIndexes = indexes[p];
    let inOuter = false;
    for (let r = 0; r < ringIndexes.length; r += 1) {
      const edges = ringIndexes[r];
      let inside = false;
      for (const edge of edges) {
        if (edge.minY > point[1] + EPSILON) break;
        if (edge.maxY < point[1] - EPSILON || edge.minX > point[0] + EPSILON) continue;
        budget.count += 1;
        if (budget.count > MAX_SEGMENT_CANDIDATES) {
          budget.exceeded = true;
          return "UNVERIFIED";
        }
        if (pointOnSegment(point, edge.a, edge.b)) return "BOUNDARY";
        if ((edge.a[1] > point[1]) !== (edge.b[1] > point[1]) &&
            point[0] < ((edge.b[0] - edge.a[0]) * (point[1] - edge.a[1])) / (edge.b[1] - edge.a[1]) + edge.a[0]) inside = !inside;
      }
      if (r === 0) inOuter = inside;
      else if (inside) inOuter = false;
    }
    if (inOuter) inAnyPolygon = true;
  }
  return inAnyPolygon ? "INSIDE" : "OUTSIDE";
}

function segmentCrossesBoundary(a, b, boundaryEdges, budget) {
  for (const edge of boundaryEdges) {
    if (edge.minX > Math.max(a[0], b[0]) + EPSILON) break;
    if (edge.maxX < Math.min(a[0], b[0]) - EPSILON ||
        edge.maxY < Math.min(a[1], b[1]) - EPSILON ||
        edge.minY > Math.max(a[1], b[1]) + EPSILON) continue;
    budget.count += 1;
    if (budget.count > MAX_SEGMENT_CANDIDATES) {
      budget.exceeded = true;
      return false;
    }
    const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const abC = orient(a, b, edge.a), abD = orient(a, b, edge.b);
    const cdA = orient(edge.a, edge.b, a), cdB = orient(edge.a, edge.b, b);
    if (((abC > EPSILON && abD < -EPSILON) || (abC < -EPSILON && abD > EPSILON)) &&
        ((cdA > EPSILON && cdB < -EPSILON) || (cdA < -EPSILON && cdB > EPSILON))) return true;
  }
  return false;
}

function boundaryEdges(geometry) {
  return ringsOf(geometry).flatMap((ring) => ring.slice(0, -1).map((a, index) => {
    const b = ring[index + 1];
    return { a, b, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) };
  })).sort((a, b) => a.minX - b.minX);
}

function geometrySamples(geometry) {
  const samples = [];
  for (const polygon of polygonsOf(geometry)) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length - 1; i += 1) {
        const a = ring[i], b = ring[i + 1];
        samples.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      }
    }
  }
  return samples;
}

function inspectContainment(child, parent, parentIndexes, parentEdges, budget) {
  const childEdges = boundaryEdges(child);
  let boundaryContacts = 0;
  for (const point of geometrySamples(child)) {
    const location = classifyPoint(point, parent, parentIndexes, budget);
    if (location === "OUTSIDE") return { status: "OUTSIDE", boundaryContacts };
    if (location === "BOUNDARY") boundaryContacts += 1;
    if (location === "UNVERIFIED" || budget.exceeded) return { status: "UNVERIFIED", boundaryContacts };
  }
  for (const edge of childEdges) {
    if (segmentCrossesBoundary(edge.a, edge.b, parentEdges, budget)) return { status: "CROSSES", boundaryContacts };
    if (budget.exceeded) return { status: "UNVERIFIED", boundaryContacts };
  }
  return { status: "CONTAINED", boundaryContacts };
}

function addFinding(findings, severity, code, details = {}) {
  findings.push({ severity, code, ...details });
}

/**
 * Read-only validation of GRID3 LGA parent codes and spatial containment.
 * Source names are diagnostic labels only; identity is resolved exclusively by sourceCode.
 */
export function buildNigeriaBoundaryHierarchyReport({ dataset, features, expected = DEFAULT_EXPECTED }) {
  if (!dataset) {
    return {
      reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_HIERARCHY",
      validatorVersion: NIGERIA_BOUNDARY_HIERARCHY_VALIDATOR_VERSION,
      outcome: "FAILED",
      counts: { states: 0, lgas: 0, total: 0, valid: 0, invalid: 0, unverified: 0 },
      findings: [{ severity: "ERROR", code: "DATASET_NOT_FOUND" }],
      features: [],
      scope: { readOnly: true, databaseMutationPerformed: false, sourceGeometryModified: false, canonicalRecordsModified: false, serviceZonesModified: false, hierarchySpatiallyValidated: false },
    };
  }

  const rows = Array.isArray(features) ? features : [];
  const states = rows.filter((feature) => feature.level === "STATE");
  const lgas = rows.filter((feature) => feature.level === "LGA");
  const findings = [];
  const notices = [];
  const stateByCode = new Map();
  const duplicateStateCodes = new Set();

  for (const state of states) {
    if (!state.sourceCode) {
      addFinding(findings, "ERROR", "STATE_SOURCE_CODE_MISSING", { sourceFeatureId: state.sourceFeatureId, sourceName: state.sourceName });
      continue;
    }
    const existing = stateByCode.get(state.sourceCode);
    if (existing) duplicateStateCodes.add(state.sourceCode);
    else stateByCode.set(state.sourceCode, state);
  }
  for (const code of duplicateStateCodes) {
    addFinding(findings, "ERROR", "DUPLICATE_STATE_SOURCE_CODE", { parentSourceCode: code });
  }

  const preparedStates = new Map();
  for (const [code, state] of stateByCode) {
    if (duplicateStateCodes.has(code)) continue;
    const validation = validateServiceZoneBoundary(state.geometry);
    if (!validation.valid) continue;
    preparedStates.set(code, {
      feature: state,
      indexes: polygonsOf(state.geometry).map((polygon) => polygon.map(buildRingIndex)),
      edges: boundaryEdges(state.geometry),
      bounds: boundsOf(state.geometry),
    });
  }

  const results = lgas.map((lga) => {
    const base = {
      featureId: lga.id,
      sourceFeatureId: lga.sourceFeatureId,
      sourceName: lga.sourceName,
      sourceCode: lga.sourceCode ?? null,
      parentSourceName: lga.parentSourceName ?? null,
      parentSourceCode: lga.parentSourceCode ?? null,
    };
    if (!lga.parentSourceCode) return { ...base, status: "UNVERIFIED", findings: [{ severity: "REVIEW", code: "PARENT_SOURCE_CODE_MISSING" }] };
    if (duplicateStateCodes.has(lga.parentSourceCode)) return { ...base, status: "UNVERIFIED", findings: [{ severity: "REVIEW", code: "PARENT_STATE_CODE_AMBIGUOUS" }] };
    const parent = preparedStates.get(lga.parentSourceCode);
    if (!parent) {
      const exists = stateByCode.has(lga.parentSourceCode);
      return { ...base, status: "UNVERIFIED", findings: [{ severity: "REVIEW", code: exists ? "PARENT_STATE_GEOMETRY_INVALID" : "PARENT_STATE_CODE_UNMATCHED" }] };
    }
    const childValidation = validateServiceZoneBoundary(lga.geometry);
    if (!childValidation.valid) return { ...base, status: "UNVERIFIED", findings: [{ severity: "REVIEW", code: "LGA_GEOMETRY_NOT_TOPOLOGY_VALID" }] };
    const childBounds = boundsOf(lga.geometry);
    if (!boundsOverlap(childBounds, parent.bounds)) {
      return { ...base, status: "INVALID", findings: [{ severity: "ERROR", code: "LGA_OUTSIDE_PARENT_STATE" }] };
    }
    const budget = { count: 0, exceeded: false };
    const childEdges = boundaryEdges(lga.geometry);
    const containment = inspectContainment(lga.geometry, parent.feature.geometry, parent.indexes, parent.edges, budget);
    if (containment.status === "UNVERIFIED") return { ...base, status: "UNVERIFIED", findings: [{ severity: "REVIEW", code: "HIERARCHY_VALIDATION_COMPLEXITY_LIMIT", comparisons: budget.count }] };
    if (containment.status !== "CONTAINED") {
      return { ...base, status: "INVALID", findings: [{ severity: "ERROR", code: containment.status === "CROSSES" ? "LGA_CROSSES_PARENT_STATE_BOUNDARY" : "LGA_OUTSIDE_PARENT_STATE" }] };
    }
    if (containment.boundaryContacts > 0) {
      notices.push({ severity: "INFO", code: "PARENT_BOUNDARY_CONTACT", sourceFeatureId: lga.sourceFeatureId, sourceName: lga.sourceName, parentSourceCode: lga.parentSourceCode, sampledBoundaryContacts: containment.boundaryContacts });
    }

    for (const [otherCode, otherState] of preparedStates) {
      if (otherCode === lga.parentSourceCode || !boundsOverlap(childBounds, otherState.bounds)) continue;
      let overlapsOtherState = false;
      for (const point of geometrySamples(lga.geometry)) {
        const location = classifyPoint(point, otherState.feature.geometry, otherState.indexes, budget);
        if (location === "INSIDE") {
          overlapsOtherState = true;
          break;
        }
        if (location === "UNVERIFIED" || budget.exceeded) {
          return { ...base, status: "UNVERIFIED", findings: [{ severity: "REVIEW", code: "HIERARCHY_VALIDATION_COMPLEXITY_LIMIT", comparisons: budget.count }] };
        }
      }
      if (!overlapsOtherState) {
        for (const edge of childEdges) {
          if (segmentCrossesBoundary(edge.a, edge.b, otherState.edges, budget)) {
            overlapsOtherState = true;
            break;
          }
          if (budget.exceeded) {
            return { ...base, status: "UNVERIFIED", findings: [{ severity: "REVIEW", code: "HIERARCHY_VALIDATION_COMPLEXITY_LIMIT", comparisons: budget.count }] };
          }
        }
      }
      if (overlapsOtherState) {
        return { ...base, status: "INVALID", findings: [{ severity: "ERROR", code: "LGA_SPANS_MULTIPLE_STATE_POLYGONS", intersectingStateSourceCode: otherCode }] };
      }
    }
    return { ...base, status: "VALID", findings: [] };
  });

  const valid = results.filter((result) => result.status === "VALID").length;
  const invalid = results.filter((result) => result.status === "INVALID").length;
  const unverified = results.filter((result) => result.status === "UNVERIFIED").length;
  for (const result of results) {
    for (const finding of result.findings) {
      findings.push({ ...finding, severity: finding.severity, level: "LGA", sourceFeatureId: result.sourceFeatureId, sourceName: result.sourceName, sourceCode: result.sourceCode, parentSourceCode: result.parentSourceCode, parentSourceName: result.parentSourceName });
    }
  }
  if (states.length !== expected.states) addFinding(findings, "ERROR", "STATE_COUNT_MISMATCH", { expected: expected.states, actual: states.length });
  if (lgas.length !== expected.lgas) addFinding(findings, "ERROR", "LGA_COUNT_MISMATCH", { expected: expected.lgas, actual: lgas.length });
  const hierarchySpatiallyValidated = states.length === expected.states && lgas.length === expected.lgas &&
    valid === expected.lgas && invalid === 0 && unverified === 0 && findings.length === 0;

  return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_HIERARCHY",
    generatedAt: new Date().toISOString(),
    validatorVersion: NIGERIA_BOUNDARY_HIERARCHY_VALIDATOR_VERSION,
    outcome: hierarchySpatiallyValidated ? "VERIFIED" : "REVIEW_REQUIRED",
    dataset: {
      id: dataset.id, sourceKey: dataset.sourceKey, sourceVersion: dataset.sourceVersion,
      sourceName: dataset.sourceName, sourceUrl: dataset.sourceUrl, license: dataset.license,
      attribution: dataset.attribution, retrievedAt: dataset.retrievedAt,
    },
    counts: { states: states.length, lgas: lgas.length, total: rows.length, valid, invalid, unverified, boundaryContactFeatures: notices.length },
    findings,
    notices,
    features: results,
    engine: {
      identityResolution: "exact parentSourceCode to unique STATE sourceCode within the same dataset version; names are never used for matching",
      coordinateModel: "WGS84 longitude/latitude evaluated in planar XY coordinates",
      numericalTolerance: EPSILON,
      maxSegmentCandidatesPerFeature: MAX_SEGMENT_CANDIDATES,
      containmentChecks: ["all LGA ring vertices", "all LGA segment midpoints", "proper crossings between LGA and parent-state boundaries"],
      boundarySemantics: "shared parent/child boundary segments and point contacts are permitted and reported as informational notices; any sampled exterior point or proper boundary crossing fails containment",
      limitations: ["This is a deterministic diagnostic, not legal-boundary certification.", "Planar longitude/latitude arithmetic does not certify geodesic topology or antimeridian-crossing geometry.", "LGA-to-state containment does not prove gap-free or overlap-free coverage among all LGAs."],
    },
    scope: {
      readOnly: true, databaseMutationPerformed: false, sourceGeometryModified: false,
      canonicalRecordsModified: false, serviceZonesModified: false, hierarchySpatiallyValidated,
    },
  };
}
