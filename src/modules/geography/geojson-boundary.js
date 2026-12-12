import polygonClipping from "polygon-clipping";

const MAX_BOUNDARY_POSITIONS = 500_000;
const MAX_SEGMENT_CANDIDATES = 5_000_000;
const EPSILON = 1e-12;

function samePoint(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a, b, p) {
  return Math.abs(cross(a, b, p)) <= EPSILON &&
    p[0] >= Math.min(a[0], b[0]) - EPSILON &&
    p[0] <= Math.max(a[0], b[0]) + EPSILON &&
    p[1] >= Math.min(a[1], b[1]) - EPSILON &&
    p[1] <= Math.max(a[1], b[1]) + EPSILON;
}

function segmentIntersectionKind(a, b, c, d) {
  const abC = cross(a, b, c);
  const abD = cross(a, b, d);
  const cdA = cross(c, d, a);
  const cdB = cross(c, d, b);
  const proper = ((abC > EPSILON && abD < -EPSILON) || (abC < -EPSILON && abD > EPSILON)) &&
    ((cdA > EPSILON && cdB < -EPSILON) || (cdA < -EPSILON && cdB > EPSILON));
  if (proper) return "cross";
  if (![abC, abD, cdA, cdB].every(value => Math.abs(value) <= EPSILON)) {
    return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b)
      ? "touch"
      : null;
  }
  const useX = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
  const aMin = Math.min(useX ? a[0] : a[1], useX ? b[0] : b[1]);
  const aMax = Math.max(useX ? a[0] : a[1], useX ? b[0] : b[1]);
  const bMin = Math.min(useX ? c[0] : c[1], useX ? d[0] : d[1]);
  const bMax = Math.max(useX ? c[0] : c[1], useX ? d[0] : d[1]);
  const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
  return overlap > EPSILON ? "overlap" : overlap >= -EPSILON ? "touch" : null;
}

function makeEdges(rings, side) {
  const edges = [];
  for (let ringIndex = 0; ringIndex < rings.length; ringIndex += 1) {
    const ring = rings[ringIndex];
    for (let index = 0; index < ring.length - 1; index += 1) {
      const a = ring[index];
      const b = ring[index + 1];
      edges.push({
        a, b, side, ringIndex, index, count: ring.length - 1,
        minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]),
        minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]),
      });
    }
  }
  return edges;
}

/**
 * Sweep edges by minimum longitude, pruning pairs whose bounding boxes cannot
 * intersect. A hard candidate budget bounds pathological dense geometries.
 */
function edgesIntersect(ringsA, ringsB, context, { sameSet = false, allowPointTouches = false } = {}) {
  const edges = sameSet
    ? makeEdges(ringsA, 0)
    : [...makeEdges(ringsA, 0), ...makeEdges(ringsB, 1)];
  edges.sort((a, b) => a.minX - b.minX || a.minY - b.minY);
  let active = [];
  let pointTouchDetected = false;

  for (const current of edges) {
    context.segmentCandidates += active.length * 2;
    if (context.segmentCandidates > MAX_SEGMENT_CANDIDATES) {
      context.exceeded = true;
      return false;
    }
    active = active.filter(edge => edge.maxX + EPSILON >= current.minX);
    for (const candidate of active) {
      if (sameSet) {
        if (candidate.ringIndex === current.ringIndex &&
            (Math.abs(candidate.index - current.index) === 1 ||
             Math.abs(candidate.index - current.index) === current.count - 1)) continue;
      } else if (candidate.side === current.side) {
        continue;
      }
      if (candidate.maxY + EPSILON < current.minY || current.maxY + EPSILON < candidate.minY) continue;

      const kind = segmentIntersectionKind(candidate.a, candidate.b, current.a, current.b);
      if (kind && (!allowPointTouches || kind === "cross" || kind === "overlap")) return true;
      if (kind === "touch") pointTouchDetected = true;
    }
    active.push(current);
  }
  return pointTouchDetected ? "touch" : false;
}

function signedArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return area / 2;
}

function pointInRing(point, ring, context) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i, i += 1) {
    if (context) {
      context.segmentCandidates += 1;
      if (context.segmentCandidates > MAX_SEGMENT_CANDIDATES) {
        context.exceeded = true;
        return 0;
      }
    }
    const a = ring[i];
    const b = ring[j];
    if (onSegment(a, b, point)) return 0;
    const crosses = ((a[1] > point[1]) !== (b[1] > point[1])) &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
    if (crosses) inside = !inside;
  }
  return inside ? 1 : -1;
}

function ringEdgesIntersect(a, b, context) {
  return edgesIntersect([a], [b], context);
}

function ringSelfIntersects(ring, context) {
  return edgesIntersect([ring], [], context, { sameSet: true });
}

function validateRing(ring, path, issues, context) {
  if (!Array.isArray(ring) || ring.length < 4) {
    issues.push(`${path} must contain at least four positions.`);
    return false;
  }
  for (let i = 0; i < ring.length; i += 1) {
    const point = ring[i];
    if (!Array.isArray(point) || point.length !== 2 ||
        !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
        point[0] < -180 || point[0] > 180 || point[1] < -90 || point[1] > 90) {
      issues.push(`${path}[${i}] must be [longitude, latitude] within WGS 84 ranges.`);
      return false;
    }
    if (i > 0 && samePoint(point, ring[i - 1])) {
      issues.push(`${path} must not contain adjacent duplicate positions.`);
      return false;
    }
  }
  if (!samePoint(ring[0], ring[ring.length - 1])) {
    issues.push(`${path} must be closed (first and last positions must match).`);
    return false;
  }
  if (Math.abs(signedArea(ring)) <= EPSILON) {
    issues.push(`${path} must enclose a non-zero area.`);
    return false;
  }
  if (ringSelfIntersects(ring, context)) {
    issues.push(`${path} must not self-intersect.`);
    return false;
  }
  return !context.exceeded;
}

function validatePolygon(rings, path, issues, context) {
  if (!Array.isArray(rings) || rings.length === 0) {
    issues.push(`${path} must contain an exterior ring.`);
    return false;
  }
  const valid = rings.map((ring, index) => validateRing(ring, `${path}[${index}]`, issues, context));
  if (valid.some(value => !value) || context.exceeded) return false;
  const exterior = rings[0];
  for (let i = 1; i < rings.length; i += 1) {
    const hole = rings[i];
    if (ringEdgesIntersect(exterior, hole, context) || pointInRing(hole[0], exterior, context) !== 1) {
      issues.push(`${path}[${i}] must be strictly inside the exterior ring and must not touch it.`);
    }
    if (context.exceeded) return false;
    for (let j = 1; j < i; j += 1) {
      if (ringEdgesIntersect(rings[j], hole, context) ||
          pointInRing(hole[0], rings[j], context) !== -1 ||
          pointInRing(rings[j][0], hole, context) !== -1) {
        issues.push(`${path}[${i}] must not overlap or touch another hole.`);
      }
      if (context.exceeded) return false;
    }
  }
  return true;
}

function pointInPolygon(point, polygon, context) {
  const outer = pointInRing(point, polygon[0], context);
  if (outer !== 1) return outer;
  for (let i = 1; i < polygon.length; i += 1) {
    const hole = pointInRing(point, polygon[i], context);
    if (hole === 0 || hole === 1) return -1;
  }
  return 1;
}

function hasInteriorPoint(polygon, other, context) {
  const ring = polygon[0];
  for (let index = 0; index < ring.length - 1; index += 1) {
    const point = ring[index];
    if (pointInPolygon(point, other, context) === 1) return true;
    if (context.exceeded) return false;
    const next = ring[index + 1];
    const midpoint = [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
    if (pointInPolygon(midpoint, other, context) === 1) return true;
    if (context.exceeded) return false;
  }
  return false;
}

function polygonsIntersect(a, b, context, { allowPointTouches = false } = {}) {
  const edgeResult = edgesIntersect(a, b, context, { allowPointTouches });
  if (edgeResult === true) return true;
  if (context.exceeded) return false;
  if (edgeResult === "touch") return hasInteriorPoint(a, b, context) || hasInteriorPoint(b, a, context);
  return pointInPolygon(a[0][0], b, context) === 1 || pointInPolygon(b[0][0], a, context) === 1;
}

export function validateServiceZoneBoundary(value) {
  const issues = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { valid: false, issues: ["Boundary must be a GeoJSON Polygon or MultiPolygon geometry object."] };
  }
  if (value.type !== "Polygon" && value.type !== "MultiPolygon") {
    return { valid: false, issues: ["Boundary type must be Polygon or MultiPolygon."] };
  }

  const positions = [];
  const pending = [value.coordinates];
  let inspectedNodes = 0;
  while (pending.length) {
    const node = pending.pop();
    inspectedNodes += 1;
    if (inspectedNodes > MAX_BOUNDARY_POSITIONS * 4) {
      return { valid: false, issues: [`Boundary coordinate structure exceeds the ${MAX_BOUNDARY_POSITIONS} position safety limit.`] };
    }
    if (!Array.isArray(node)) continue;
    if (node.length === 2 && node.every(Number.isFinite)) positions.push(node);
    else for (const child of node) pending.push(child);
  }
  if (positions.length > MAX_BOUNDARY_POSITIONS) {
    return { valid: false, issues: [`Boundary exceeds the ${MAX_BOUNDARY_POSITIONS} position safety limit.`] };
  }

  const context = { segmentCandidates: 0, exceeded: false };
  if (value.type === "Polygon") {
    validatePolygon(value.coordinates, "coordinates", issues, context);
  } else if (!Array.isArray(value.coordinates) || value.coordinates.length === 0) {
    issues.push("coordinates must contain at least one polygon.");
  } else {
    const polygons = value.coordinates;
    const valid = polygons.map((polygon, index) => validatePolygon(polygon, `coordinates[${index}]`, issues, context));
    if (valid.every(Boolean) && !context.exceeded) {
      for (let i = 0; i < polygons.length; i += 1) {
        for (let j = i + 1; j < polygons.length; j += 1) {
          if (polygonsIntersect(polygons[i], polygons[j], context, { allowPointTouches: true })) {
            issues.push(`coordinates[${i}] must not overlap or share a boundary segment with coordinates[${j}].`);
          }
          if (context.exceeded) break;
        }
        if (context.exceeded) break;
      }
    }
  }

  if (context.exceeded) {
    return { valid: false, issues: ["Boundary validation exceeded the 5000000 segment candidate budget."] };
  }
  return { valid: issues.length === 0, issues };
}

export const serviceZoneBoundaryPositionLimit = MAX_BOUNDARY_POSITIONS;

/**
 * Classifies a WGS84 point against a validated Polygon/MultiPolygon boundary.
 * Polygon edges are inclusive and reported separately so overlapping zone edges
 * can be treated as ambiguous by the caller.
 */
export function classifyPointInValidatedServiceZoneBoundary(boundary, point) {
  if (!Array.isArray(point) || point.length !== 2 ||
      !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
      point[0] < -180 || point[0] > 180 || point[1] < -90 || point[1] > 90) return "invalid";
  const polygons = boundary.type === "Polygon" ? [boundary.coordinates] : boundary.coordinates;
  let onBoundary = false;
  for (const polygon of polygons) {
    const result = pointInPolygon(point, polygon);
    if (result === 1) return "inside";
    if (result === 0) onBoundary = true;
  }
  return onBoundary ? "boundary" : "outside";
}

export function classifyPointInServiceZoneBoundary(boundary, point) {
  const validation = validateServiceZoneBoundary(boundary);
  if (!validation.valid) return "invalid";
  return classifyPointInValidatedServiceZoneBoundary(boundary, point);
}

/**
 * Returns true when two valid service-zone boundaries overlap or touch.
 * Polygon holes are respected by point containment; all ring edges participate
 * in intersection checks. This is an operational warning, not a replacement
 * for booking-time ambiguity detection.
 */
export function serviceZoneBoundariesOverlapValidated(first, second) {
  const firstPolygons = first.type === "Polygon" ? [first.coordinates] : first.coordinates;
  const secondPolygons = second.type === "Polygon" ? [second.coordinates] : second.coordinates;
  const context = { segmentCandidates: 0, exceeded: false };
  for (const a of firstPolygons) {
    for (const b of secondPolygons) {
      if (polygonsIntersect(a, b, context)) return true;
      if (context.exceeded) return true;
    }
  }
  return false;
}

/**
 * Exact area containment for validated GeoJSON Polygon/MultiPolygon values.
 */
export function serviceZoneBoundaryContainsValidated(container, candidate) {
  const containerMulti = container.type === "Polygon" ? [container.coordinates] : container.coordinates;
  const candidateMulti = candidate.type === "Polygon" ? [candidate.coordinates] : candidate.coordinates;
  try { return polygonClipping.difference(candidateMulti, containerMulti).length === 0; }
  catch { return false; }
}

export function serviceZoneBoundaryContainedByUnionValidated(containers, candidate) {
  if (!Array.isArray(containers) || containers.length === 0) return false;
  const candidateMulti = candidate.type === "Polygon" ? [candidate.coordinates] : candidate.coordinates;
  try {
    const containerMulti = containers.map(container =>
      container.type === "Polygon" ? [container.coordinates] : container.coordinates);
    const union = polygonClipping.union(...containerMulti);
    return union.length > 0 && polygonClipping.difference(candidateMulti, union).length === 0;
  } catch {
    return false;
  }
}

export function serviceZoneBoundariesOverlap(first, second) {
  if (!validateServiceZoneBoundary(first).valid || !validateServiceZoneBoundary(second).valid) return false;
  return serviceZoneBoundariesOverlapValidated(first, second);
}
