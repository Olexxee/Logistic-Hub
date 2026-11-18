import { validateServiceZoneBoundary, classifyPointInValidatedServiceZoneBoundary } from "./geojson-boundary.js";

export const NIGERIA_BOUNDARY_COVERAGE_VALIDATOR_VERSION = "grid3-lga-coverage/1.0.0";
const EPSILON = 1e-12;
const MAX_PAIR_CANDIDATES = 2_000_000;
const MAX_SAMPLE_POINTS_PER_STATE = 250_000;
const MAX_REPORTED_GAP_CANDIDATES_PER_STATE = 100;
const SAMPLE_STEP_DEGREES = 0.05;

const polygonsOf = (g) => g.type === "Polygon" ? [g.coordinates] : g.coordinates;
const ringsOf = (g) => polygonsOf(g).flat();
const boundsOf = (g) => ringsOf(g).flat().reduce((b, p) => ({
  minX: Math.min(b.minX, p[0]), minY: Math.min(b.minY, p[1]),
  maxX: Math.max(b.maxX, p[0]), maxY: Math.max(b.maxY, p[1]),
}), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const overlapsBounds = (a, b) => a.minX <= b.maxX + EPSILON && a.maxX + EPSILON >= b.minX &&
  a.minY <= b.maxY + EPSILON && a.maxY + EPSILON >= b.minY;

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function properCross(a, b, c, d) {
  const abC = cross(a, b, c), abD = cross(a, b, d);
  const cdA = cross(c, d, a), cdB = cross(c, d, b);
  return ((abC > EPSILON && abD < -EPSILON) || (abC < -EPSILON && abD > EPSILON)) &&
    ((cdA > EPSILON && cdB < -EPSILON) || (cdA < -EPSILON && cdB > EPSILON));
}
function ringEdges(geometry) {
  return ringsOf(geometry).flatMap((ring) => ring.slice(0, -1).map((a, i) => {
    const b = ring[i + 1];
    return { a, b, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]),
      minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) };
  }));
}
function interiorOverlap(a, b, budget) {
  // Exact duplicate geometries are an overlap even though every boundary sample is on-edge.
  if (JSON.stringify(a) === JSON.stringify(b)) return true;
  const edgesA = ringEdges(a), edgesB = ringEdges(b);
  const all = [...edgesA.map((e) => ({ ...e, side: 0 })), ...edgesB.map((e) => ({ ...e, side: 1 }))]
    .sort((x, y) => x.minX - y.minX);
  let active = [];
  for (const edge of all) {
    active = active.filter((candidate) => candidate.maxX + EPSILON >= edge.minX);
    for (const candidate of active) {
      if (candidate.side === edge.side || candidate.maxY + EPSILON < edge.minY ||
          edge.maxY + EPSILON < candidate.minY) continue;
      budget.pairs += 1;
      if (budget.pairs > MAX_PAIR_CANDIDATES) { budget.exceeded = true; return false; }
      if (properCross(candidate.a, candidate.b, edge.a, edge.b)) return true;
    }
    active.push(edge);
  }
  const samples = (g) => ringsOf(g).flatMap((ring) => ring.slice(0, -1).flatMap((point, index) => {
    const next = ring[index + 1];
    return [point, [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2]];
  }));
  for (const point of samples(a)) {
    if (classifyPointInValidatedServiceZoneBoundary(b, point) === "inside") return true;
  }
  for (const point of samples(b)) {
    if (classifyPointInValidatedServiceZoneBoundary(a, point) === "inside") return true;
  }
  return false;
}
function featureLabel(feature) {
  return { sourceFeatureId: feature.sourceFeatureId, sourceCode: feature.sourceCode ?? null,
    sourceName: feature.sourceName ?? null, parentSourceCode: feature.parentSourceCode ?? null };
}
function pointSegmentDistanceMeters(point, a, b) {
  const latitudeScale = 110574;
  const longitudeScale = 111320 * Math.cos(point[1] * Math.PI / 180);
  const ax = (a[0] - point[0]) * longitudeScale;
  const ay = (a[1] - point[1]) * latitudeScale;
  const bx = (b[0] - point[0]) * longitudeScale;
  const by = (b[1] - point[1]) * latitudeScale;
  const dx = bx - ax, dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared));
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function nearestLgaBoundary(point, indexedLgas) {
  const latitudeScale = 110574;
  const longitudeScale = 111320 * Math.cos(point[1] * Math.PI / 180);
  let nearest = null, bestDistance = Infinity;
  for (const entry of indexedLgas) {
    const dx = point[0] < entry.bounds.minX ? entry.bounds.minX - point[0]
      : point[0] > entry.bounds.maxX ? point[0] - entry.bounds.maxX : 0;
    const dy = point[1] < entry.bounds.minY ? entry.bounds.minY - point[1]
      : point[1] > entry.bounds.maxY ? point[1] - entry.bounds.maxY : 0;
    const boundsDistance = Math.hypot(dx * longitudeScale, dy * latitudeScale);
    if (boundsDistance > bestDistance) continue;
    for (const ring of ringsOf(entry.lga.geometry)) {
      for (let i = 0; i < ring.length - 1; i += 1) {
        const distance = pointSegmentDistanceMeters(point, ring[i], ring[i + 1]);
        if (distance < bestDistance) {
          bestDistance = distance;
          nearest = { sourceFeatureId: entry.lga.sourceFeatureId, sourceCode: entry.lga.sourceCode ?? null,
            sourceName: entry.lga.sourceName ?? null, distanceMetersApprox: Number(distance.toFixed(1)) };
        }
      }
    }
  }
  return nearest;
}
function sampleStateCoverage(state, lgas, budget) {
  const bounds = boundsOf(state.geometry);
  const width = Math.floor((bounds.maxX - bounds.minX) / SAMPLE_STEP_DEGREES) + 1;
  const height = Math.floor((bounds.maxY - bounds.minY) / SAMPLE_STEP_DEGREES) + 1;
  if (width * height > MAX_SAMPLE_POINTS_PER_STATE) return { status: "UNVERIFIED", sampled: 0, uncovered: 0, gapCandidates: [], gapCandidatesTruncated: false };
  const indexedLgas = lgas.map((lga) => ({ lga, bounds: boundsOf(lga.geometry) }));
  let sampled = 0, uncovered = 0;
  const gapCandidates = [];
  for (let y = bounds.minY + SAMPLE_STEP_DEGREES / 2; y <= bounds.maxY; y += SAMPLE_STEP_DEGREES) {
    for (let x = bounds.minX + SAMPLE_STEP_DEGREES / 2; x <= bounds.maxX; x += SAMPLE_STEP_DEGREES) {
      const point = [x, y];
      if (classifyPointInValidatedServiceZoneBoundary(state.geometry, point) !== "inside") continue;
      sampled += 1;
      const candidates = indexedLgas.filter(({ bounds: b }) => x >= b.minX - EPSILON && x <= b.maxX + EPSILON &&
        y >= b.minY - EPSILON && y <= b.maxY + EPSILON);
      if (!candidates.some(({ lga }) => {
        const location = classifyPointInValidatedServiceZoneBoundary(lga.geometry, point);
        return location === "inside" || location === "boundary";
      })) {
        uncovered += 1;
        if (gapCandidates.length < MAX_REPORTED_GAP_CANDIDATES_PER_STATE) {
          gapCandidates.push({ longitude: Number(x.toFixed(8)), latitude: Number(y.toFixed(8)),
            nearestLgaBoundary: nearestLgaBoundary(point, indexedLgas) });
        }
      }
      budget.samples += 1;
      if (budget.samples > MAX_SAMPLE_POINTS_PER_STATE * 37) return { status: "UNVERIFIED", sampled, uncovered, gapCandidates, gapCandidatesTruncated: uncovered > gapCandidates.length };
    }
  }
  return { status: "SAMPLED", sampled, uncovered, gapCandidates, gapCandidatesTruncated: uncovered > gapCandidates.length };
}

/**
 * Read-only LGA coverage diagnostics grouped by GRID3 parent state source code.
 * Pairwise overlap checks distinguish positive-area intersections from shared edges/points.
 * Gap detection is explicitly sampled and cannot certify complete polygon coverage.
 */
export function buildNigeriaBoundaryCoverageReport({ dataset, features, expected = { states: 37, lgas: 774 } }) {
  if (!dataset) return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_COVERAGE", validatorVersion: NIGERIA_BOUNDARY_COVERAGE_VALIDATOR_VERSION,
    outcome: "FAILED", counts: { states: 0, lgas: 0, overlapPairs: 0, unverifiedStates: 0, sampledStates: 0, gapCandidateSamples: 0 },
    findings: [{ severity: "ERROR", code: "DATASET_NOT_FOUND" }], states: [],
    scope: { readOnly: true, databaseMutationPerformed: false, sourceGeometryModified: false, canonicalRecordsModified: false, serviceZonesModified: false, coverageCertified: false },
  };
  const rows = Array.isArray(features) ? features : [];
  const states = rows.filter((f) => f.level === "STATE");
  const lgas = rows.filter((f) => f.level === "LGA");
  const findings = [];
  const stateResults = [];
  let overlapPairs = 0, unverifiedStates = 0, sampledStates = 0, gapCandidateSamples = 0;
  for (const state of states) {
    const assigned = lgas.filter((lga) => lga.parentSourceCode === state.sourceCode);
    const stateFindings = [];
    const valid = validateServiceZoneBoundary(state.geometry).valid;
    const invalidLgas = assigned.filter((lga) => !validateServiceZoneBoundary(lga.geometry).valid);
    if (!valid || invalidLgas.length) {
      unverifiedStates += 1;
      stateResults.push({ ...featureLabel(state), status: "UNVERIFIED", lgaCount: assigned.length,
        findings: [{ severity: "REVIEW", code: !valid ? "STATE_GEOMETRY_INVALID" : "ASSIGNED_LGA_GEOMETRY_INVALID" }] });
      continue;
    }
    const ordered = assigned.map((feature) => ({ feature, bounds: boundsOf(feature.geometry) }))
      .sort((a, b) => a.bounds.minX - b.bounds.minX);
    const active = [];
    const budget = { pairs: 0, samples: 0 };
    let complexityExceeded = false;
    for (const current of ordered) {
      for (let i = active.length - 1; i >= 0; i -= 1) if (active[i].bounds.maxX + EPSILON < current.bounds.minX) active.splice(i, 1);
      for (const candidate of active) {
        if (!overlapsBounds(candidate.bounds, current.bounds)) continue;
        if (interiorOverlap(candidate.feature.geometry, current.feature.geometry, budget)) {
          overlapPairs += 1;
          stateFindings.push({ severity: "ERROR", code: "LGA_INTERIOR_OVERLAP",
            first: featureLabel(candidate.feature), second: featureLabel(current.feature) });
        }
        if (budget.exceeded) { complexityExceeded = true; break; }
      }
      if (complexityExceeded) break;
      active.push(current);
    }
    if (complexityExceeded) {
      unverifiedStates += 1;
      stateResults.push({ ...featureLabel(state), status: "UNVERIFIED", lgaCount: assigned.length,
        findings: [...stateFindings, { severity: "REVIEW", code: "OVERLAP_CANDIDATE_LIMIT", comparisons: budget.pairs }] });
      continue;
    }
    const coverage = sampleStateCoverage(state, assigned, budget);
    if (coverage.status !== "SAMPLED") {
      unverifiedStates += 1;
      stateResults.push({ ...featureLabel(state), status: "UNVERIFIED", lgaCount: assigned.length,
        overlapPairs: stateFindings.length, sampledCoverage: coverage,
        findings: [...stateFindings, { severity: "REVIEW", code: "COVERAGE_SAMPLE_LIMIT" }] });
      continue;
    }
    sampledStates += 1;
    gapCandidateSamples += coverage.uncovered;
    if (stateFindings.length) findings.push(...stateFindings.map((f) => ({ ...f, stateSourceCode: state.sourceCode })));
    stateResults.push({ ...featureLabel(state), status: stateFindings.length ? "INVALID" : "VALID",
      lgaCount: assigned.length, overlapPairs: stateFindings.length, sampledCoverage: coverage, findings: stateFindings });
  }
  if (states.length !== expected.states) findings.push({ severity: "ERROR", code: "STATE_COUNT_MISMATCH", expected: expected.states, actual: states.length });
  if (lgas.length !== expected.lgas) findings.push({ severity: "ERROR", code: "LGA_COUNT_MISMATCH", expected: expected.lgas, actual: lgas.length });
  const invalidStates = stateResults.filter((s) => s.status === "INVALID").length;
  const coverageCertified = false;
  const outcome = findings.length || unverifiedStates || invalidStates ? "REVIEW_REQUIRED" : "DIAGNOSTIC_COMPLETE";
  return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_COVERAGE", generatedAt: new Date().toISOString(),
    validatorVersion: NIGERIA_BOUNDARY_COVERAGE_VALIDATOR_VERSION,
    dataset: { id: dataset.id, sourceKey: dataset.sourceKey, sourceVersion: dataset.sourceVersion,
      sourceName: dataset.sourceName, sourceUrl: dataset.sourceUrl, license: dataset.license,
      attribution: dataset.attribution, retrievedAt: dataset.retrievedAt },
    outcome,
    counts: { states: states.length, lgas: lgas.length, overlapPairs, invalidStates, unverifiedStates, sampledStates, gapCandidateSamples },
    findings, states: stateResults,
    engine: {
      overlapMethod: "per-state longitude-sorted LGA bounding-box sweep; positive-area overlap requires proper boundary crossing, an interior vertex, or exact duplicate geometry",
      sharedBoundarySemantics: "shared edges and isolated point contacts are not reported as interior overlap",
      gapMethod: "deterministic 0.05-degree interior sample grid against the state polygon and assigned LGA polygons",
      gapSemantics: "uncovered samples are gap candidates only; zero uncovered samples does not prove gap-free polygon coverage",
      maxOverlapCandidateComparisonsPerState: MAX_PAIR_CANDIDATES,
      maxCoverageSamplesPerState: MAX_SAMPLE_POINTS_PER_STATE,
      coordinateModel: "WGS84 longitude/latitude evaluated in planar XY coordinates",
      limitations: ["Sampled gap candidates are not polygonized gap geometries or exhaustive coverage proof.",
        "Coastlines, islands, enclaves, water and source precision may affect interpretation.",
        "This diagnostic does not certify legal boundaries, geodesic topology, antimeridian behaviour or complete state coverage."]
    },
    scope: { readOnly: true, databaseMutationPerformed: false, sourceGeometryModified: false,
      canonicalRecordsModified: false, serviceZonesModified: false, coverageCertified }
  };
}
