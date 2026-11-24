const EARTH_RADIUS_M = 6378137;
const STANDARD_PARALLEL = Math.PI / 6;
const X_SCALE = EARTH_RADIUS_M * Math.cos(STANDARD_PARALLEL);
const Y_SCALE = EARTH_RADIUS_M / Math.cos(STANDARD_PARALLEL);
const EDGE_PRECISION = 1e3; // millimetre precision in projected metres
const SAMPLE_SPACING_M = 250;
const SEARCH_CELL_M = 5000;
const MAX_SEARCH_RING = 12;

const normalize = value => String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("en")
  .replace(/[’‘`´]/g, "'").replace(/[‐-‒–—]/g, "-").replace(/\s+/g, " ");
const stateKey = value => {
  const key = normalize(value);
  return key === "fct" || key === "federal capital territory" ? "federal capital territory" : key;
};

// These are source-label corrections, not global aliases. Keep the raw OSGOF
// label in the report so the source spelling remains auditable.
const OSGOF_STATE_LABEL_ALIASES = new Map([
  ["akwa lbom", { key: "akwa ibom", canonicalName: "Akwa Ibom", rule: "OSGOF_SOURCE_LABEL_TYPO_AKWA_LBOM" }],
  ["nassarawa", { key: "nasarawa", canonicalName: "Nasarawa", rule: "OSGOF_SOURCE_LABEL_TYPO_NASSARAWA" }],
]);
function resolveOsgofStateIdentity(value) {
  const sourceLabel = String(value ?? "").trim();
  const normalizedLabel = normalize(sourceLabel);
  const alias = OSGOF_STATE_LABEL_ALIASES.get(normalizedLabel);
  return {
    key: alias?.key ?? stateKey(sourceLabel),
    sourceLabel,
    canonicalName: alias?.canonicalName ?? sourceLabel,
    normalizationRule: alias?.rule ?? (stateKey(sourceLabel) === "federal capital territory" && normalizedLabel === "fct"
      ? "FCT_EQUIVALENCE"
      : null),
  };
}
const project = ([longitude, latitude]) => {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(latitude) > 90) {
    throw new Error("Invalid GeoJSON coordinate.");
  }
  const lon = longitude * Math.PI / 180;
  const lat = latitude * Math.PI / 180;
  return [X_SCALE * lon, Y_SCALE * Math.sin(lat)];
};
const pointKey = point => Math.round(point[0] * EDGE_PRECISION) + "," + Math.round(point[1] * EDGE_PRECISION);
const edgeKey = (a, b) => {
  const ka = pointKey(a), kb = pointKey(b);
  return ka < kb ? ka + "|" + kb : kb + "|" + ka;
};

function polygonRings(geometry) {
  if (!geometry || !["Polygon", "MultiPolygon"].includes(geometry.type)) {
    throw new Error("Only Polygon and MultiPolygon geometries are supported.");
  }
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.flatMap(polygon => polygon);
}
function collectEdges(features, label) {
  const counts = new Map();
  for (const feature of features) {
    for (const ring of polygonRings(feature.geometry)) {
      for (let i = 1; i < ring.length; i++) {
        const a = project(ring[i - 1]), b = project(ring[i]);
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01) continue;
        const key = edgeKey(a, b);
        const entry = counts.get(key);
        if (entry) entry.count++;
        else counts.set(key, { a, b, count: 1 });
      }
    }
  }
  const edges = [...counts.values()].filter(edge => edge.count === 1);
  const repeated = [...counts.values()].filter(edge => edge.count > 1).length;
  if (!edges.length) throw new Error(label + " produced no external boundary edges.");
  return { edges, repeatedEdgeKeys: repeated, candidateEdgeKeys: counts.size };
}
function dissolveOsgofByState(features) {
  const grouped = new Map();
  for (const feature of features) {
    const identity = resolveOsgofStateIdentity(feature.properties?.adm1nm);
    const { key, sourceLabel, canonicalName, normalizationRule } = identity;
    const code = String(feature.properties?.adm1cd ?? "").trim();
    if (!key || !sourceLabel || !code) throw new Error("OSGOF feature is missing adm1nm or adm1cd.");
    const existing = grouped.get(key);
    if (existing && existing.code !== code) throw new Error("OSGOF has conflicting ADM1 codes for " + key + ".");
    if (existing && existing.sourceLabel !== sourceLabel) {
      throw new Error("OSGOF has multiple source State labels resolving to " + key + ".");
    }
    if (existing) existing.features.push(feature);
    else grouped.set(key, { code, sourceLabel, canonicalName, normalizationRule, features: [feature] });
  }
  return grouped;
}
function sampleEdges(edges, spacing = SAMPLE_SPACING_M) {
  const points = [];
  for (const { a, b } of edges) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.max(1, Math.ceil(length / spacing));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return points;
}
function spatialIndex(points) {
  const cells = new Map();
  for (const point of points) {
    const x = Math.floor(point[0] / SEARCH_CELL_M), y = Math.floor(point[1] / SEARCH_CELL_M);
    const key = x + ":" + y;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(point);
  }
  return cells;
}
function directedDistances(source, target) {
  const index = spatialIndex(target);
  return source.map(point => {
    const cx = Math.floor(point[0] / SEARCH_CELL_M), cy = Math.floor(point[1] / SEARCH_CELL_M);
    let best = Infinity;
    for (let ring = 0; ring <= MAX_SEARCH_RING; ring++) {
      for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        for (const candidate of index.get((cx + dx) + ":" + (cy + dy)) ?? []) {
          best = Math.min(best, Math.hypot(point[0] - candidate[0], point[1] - candidate[1]));
        }
      }
      if (Number.isFinite(best) && ring * SEARCH_CELL_M >= best + SEARCH_CELL_M * Math.SQRT2) break;
    }
    return best;
  });
}
const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
};
function compareBoundaries(a, b) {
  const ap = sampleEdges(a.edges), bp = sampleEdges(b.edges);
  const ab = directedDistances(ap, bp), ba = directedDistances(bp, ap);
  const distances = [...ab, ...ba].filter(Number.isFinite);
  if (distances.length !== ab.length + ba.length) {
    throw new Error("Boundary distance search exceeded its configured radius; increase MAX_SEARCH_RING.");
  }
  const within500m = values => values.filter(value => value <= 500).length / values.length * 100;
  return {
    samplingSpacingMeters: SAMPLE_SPACING_M,
    sourceBoundarySamples: ap.length,
    targetBoundarySamples: bp.length,
    sourceToTarget: {
      medianMeters: quantile(ab, 0.5), p95Meters: quantile(ab, 0.95),
      maximumSampledMeters: Math.max(...ab), within500mPercent: within500m(ab),
    },
    targetToSource: {
      medianMeters: quantile(ba, 0.5), p95Meters: quantile(ba, 0.95),
      maximumSampledMeters: Math.max(...ba), within500mPercent: within500m(ba),
    },
    symmetricSampledHausdorffMeters: Math.max(Math.max(...ab), Math.max(...ba)),
    interpretation: "Sampled boundary proximity only; not a legal boundary determination or polygon overlay.",
  };
}
function indexUnique(features, getName, label) {
  const result = new Map();
  for (const feature of features) {
    const key = stateKey(getName(feature));
    if (!key || result.has(key)) throw new Error(label + " contains a missing or duplicate State identity: " + key);
    result.set(key, feature);
  }
  return result;
}

export function buildNigeriaPolygonBoundaryDiagnostics({ grid3, ocha, osgof, generatedAt = new Date().toISOString() }) {
  for (const [label, collection] of [["GRID3", grid3], ["OCHA", ocha], ["OSGOF", osgof]]) {
    if (collection?.type !== "FeatureCollection" || !Array.isArray(collection.features)) {
      throw new Error(label + " must be a GeoJSON FeatureCollection.");
    }
  }
  const grid = indexUnique(grid3.features, f => f.properties?.statename, "GRID3 State layer");
  const ochaStateName = feature => feature.properties?.adm1_en ?? feature.properties?.adm1_name;
  const humanitarian = indexUnique(ocha.features, ochaStateName, "OCHA State layer");
  const osm = dissolveOsgofByState(osgof.features);
  if (grid.size !== 37 || humanitarian.size !== 37 || osm.size !== 37) {
    throw new Error("Expected exactly 37 States in GRID3, OCHA and OSGOF ADM1 grouping.");
  }
  const states = [...grid.keys()].sort();
  if (states.some(key => !humanitarian.has(key) || !osm.has(key))) {
    throw new Error("The three source inventories do not contain the same normalized 37-State set.");
  }
  const items = [];
  for (const key of states) {
    const gridEdges = collectEdges([grid.get(key)], "GRID3 " + key);
    const ochaEdges = collectEdges([humanitarian.get(key)], "OCHA " + key);
    const osgofGroup = osm.get(key);
    const osgofEdges = collectEdges(osgofGroup.features, "OSGOF " + key);
    items.push({
      state: ochaStateName(humanitarian.get(key)),
      sourceIdentity: {
        grid3: { name: grid.get(key).properties.statename, code: grid.get(key).properties.statecode ?? null },
        ocha: { name: ochaStateName(humanitarian.get(key)), code: humanitarian.get(key).properties.adm1_pcode ?? null },
        osgof: {
          name: osgofGroup.sourceLabel,
          code: osgofGroup.code,
          lgaFeatureCount: osgofGroup.features.length,
          canonicalStateIdentity: osgofGroup.canonicalName,
          identityNormalizationRule: osgofGroup.normalizationRule,
        },
      },
      boundaryConstruction: {
        grid3ExternalEdgeKeys: gridEdges.edges.length,
        ochaExternalEdgeKeys: ochaEdges.edges.length,
        osgofExternalEdgeKeys: osgofEdges.edges.length,
        osgofRepeatedEdgeKeysRemoved: osgofEdges.repeatedEdgeKeys,
        osgofCandidateEdgeKeys: osgofEdges.candidateEdgeKeys,
        osgofDissolveMethod: "Exact reversed/shared edge cancellation after 1 mm projected-endpoint quantization",
        osgofDissolveCaveat: "Non-identical segmentation along shared LGA borders may leave internal edges; inspect source topology before treating the dissolved outline as authoritative.",
      },
      comparisons: {
        grid3VsOcha: compareBoundaries(gridEdges, ochaEdges),
        grid3VsOsgof: compareBoundaries(gridEdges, osgofEdges),
        ochaVsOsgof: compareBoundaries(ochaEdges, osgofEdges),
      },
      reviewStatus: "PENDING_HUMAN_GEOMETRY_AND_LINEAGE_REVIEW",
    });
  }
  return {
    reportType: "NIGERIA_THREE_SOURCE_POLYGON_BOUNDARY_DIAGNOSTICS",
    schemaVersion: 1,
    generatedAt,
    outcome: "DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW",
    method: {
      inputCrs: "EPSG:4326",
      analysisCrs: "EPSG:6933",
      distanceMethod: "Projected equal-area planar distance between regularly sampled boundary points",
      sampleSpacingMeters: SAMPLE_SPACING_M,
      matching: "Normalized State names with FCT equivalence; OSGOF-only source-label aliases Akwa lbom -> Akwa Ibom and Nassarawa -> Nasarawa; raw OSGOF labels retained and ADM1 codes checked for consistency",
      metrics: ["directed median/p95/maximum sampled boundary distance", "percentage of samples within 500m", "symmetric sampled Hausdorff distance"],
    },
    sourceLimitations: [
      "OSGOF State outlines are reconstructed from LGA polygons; exact shared-edge cancellation may not remove differently segmented internal borders.",
      "Sampled distances are approximations and do not calculate polygon symmetric difference or legal boundary displacement.",
      "GRID3 and OCHA lineage may overlap; OSGOF lineage remains unverified until independently documented.",
      "No source is designated legally authoritative by this diagnostic.",
    ],
    counts: { states: items.length, osgofLgaFeatures: osgof.features.length },
    safety: {
      databaseMutationPerformed: false, adjudicationRegisterModified: false, stateDecisionsChanged: false,
      lgaDecisionsChanged: false, mappingsApproved: false, canonicalGeographyModified: false, serviceZonesModified: false,
    },
    items,
  };
}
