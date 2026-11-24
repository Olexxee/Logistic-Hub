import polygonClipping from "polygon-clipping";

const R = 6378137;
const X = R * Math.cos(Math.PI / 6);
const Y = R / Math.cos(Math.PI / 6);
const KM2 = 1_000_000;

const normalize = value => String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("en")
  .replace(/[’‘\x60´]/g, "'").replace(/[‐-‒–—]/g, "-").replace(/\s+/g, " ");
const stateKey = value => {
  const key = normalize(value);
  if (key === "fct" || key === "federal capital territory") return "federal capital territory";
  if (key === "akwa lbom") return "akwa ibom";
  if (key === "nassarawa") return "nasarawa";
  return key;
};
const project = ([longitude, latitude]) => {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error("Invalid GeoJSON coordinate in polygon overlay input.");
  }
  const lon = longitude * Math.PI / 180;
  const lat = latitude * Math.PI / 180;
  return [X * lon, Y * Math.sin(lat)];
};

function assertFeatureCollection(collection, label) {
  if (collection?.type !== "FeatureCollection" || !Array.isArray(collection.features) || !collection.features.length) {
    throw new Error(label + " must be a non-empty GeoJSON FeatureCollection.");
  }
}
function geometryToMultiPolygon(geometry, label) {
  if (!geometry || !["Polygon", "MultiPolygon"].includes(geometry.type)) {
    throw new Error(label + " must contain only Polygon or MultiPolygon geometry.");
  }
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  if (!polygons.length) throw new Error(label + " contains an empty polygon geometry.");
  return polygons.map((polygon, polygonIndex) => {
    if (!Array.isArray(polygon) || !polygon.length) throw new Error(label + " contains a polygon without rings.");
    return polygon.map((ring, ringIndex) => {
      if (!Array.isArray(ring) || ring.length < 4) throw new Error(label + " contains a ring with fewer than four positions.");
      const projected = ring.map(project);
      const first = projected[0], last = projected[projected.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        throw new Error(label + " contains an unclosed linear ring at polygon " + polygonIndex + ", ring " + ringIndex + ".");
      }
      return projected;
    });
  });
}
function indexUnique(features, getName, label) {
  const result = new Map();
  for (const feature of features) {
    const rawName = getName(feature);
    const key = stateKey(rawName);
    if (!key || result.has(key)) throw new Error(label + " contains a missing or duplicate State identity: " + key);
    result.set(key, feature);
  }
  return result;
}
function groupOsgof(features) {
  const groups = new Map();
  for (const feature of features) {
    const rawName = String(feature.properties?.adm1nm ?? "").trim();
    const key = stateKey(rawName);
    const code = String(feature.properties?.adm1cd ?? "").trim();
    if (!key || !rawName || !code) throw new Error("OSGOF feature is missing adm1nm or adm1cd.");
    const group = groups.get(key);
    if (group && group.code !== code) throw new Error("OSGOF has conflicting ADM1 codes for " + rawName + ".");
    if (group && group.rawName !== rawName) throw new Error("OSGOF has multiple source State labels resolving to " + rawName + ".");
    if (group) group.features.push(feature);
    else groups.set(key, { rawName, code, features: [feature] });
  }
  return groups;
}
function ringArea(ring) {
  let sum = 0;
  for (let i = 1; i < ring.length; i++) {
    sum += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
  }
  return sum / 2;
}
function multiPolygonArea(geometry) {
  let total = 0;
  for (const polygon of geometry) {
    if (!polygon.length) continue;
    total += Math.abs(ringArea(polygon[0]));
    for (let i = 1; i < polygon.length; i++) total -= Math.abs(ringArea(polygon[i]));
  }
  if (total < -0.01) throw new Error("Polygon overlay produced a negative net area.");
  return Math.max(0, total);
}
function componentCounts(geometry) {
  return {
    polygonCount: geometry.length,
    holeCount: geometry.reduce((sum, polygon) => sum + Math.max(0, polygon.length - 1), 0),
  };
}
function areaKm2(areaM2) {
  return Number((areaM2 / KM2).toFixed(6));
}
function compareGeometries(left, right) {
  const leftArea = multiPolygonArea(left);
  const rightArea = multiPolygonArea(right);
  const intersection = polygonClipping.intersection(left, right);
  const union = polygonClipping.union(left, right);
  const leftOnly = polygonClipping.difference(left, right);
  const rightOnly = polygonClipping.difference(right, left);
  const intersectionArea = multiPolygonArea(intersection);
  const unionArea = multiPolygonArea(union);
  const leftOnlyArea = multiPolygonArea(leftOnly);
  const rightOnlyArea = multiPolygonArea(rightOnly);
  const symmetricDifferenceArea = leftOnlyArea + rightOnlyArea;
  const ratio = (numerator, denominator) => denominator > 0 ? Number((numerator / denominator).toFixed(8)) : null;
  return {
    areaKm2: { left: areaKm2(leftArea), right: areaKm2(rightArea) },
    intersectionAreaKm2: areaKm2(intersectionArea),
    unionAreaKm2: areaKm2(unionArea),
    symmetricDifferenceAreaKm2: areaKm2(symmetricDifferenceArea),
    leftOnlyAreaKm2: areaKm2(leftOnlyArea),
    rightOnlyAreaKm2: areaKm2(rightOnlyArea),
    intersectionOverUnion: ratio(intersectionArea, unionArea),
    leftAreaCoveredByRight: ratio(intersectionArea, leftArea),
    rightAreaCoveredByLeft: ratio(intersectionArea, rightArea),
    symmetricDifferenceOverUnion: ratio(symmetricDifferenceArea, unionArea),
    leftGeometry: componentCounts(left),
    rightGeometry: componentCounts(right),
    intersectionGeometry: componentCounts(intersection),
    unionGeometry: componentCounts(union),
    interpretation: "Planar boolean overlay in an equal-area projected CRS; geometric comparison only, not legal boundary evidence.",
  };
}

export function buildNigeriaStatePolygonOverlay({ grid3, ocha, osgof, generatedAt = new Date().toISOString() }) {
  assertFeatureCollection(grid3, "GRID3 State layer");
  assertFeatureCollection(ocha, "OCHA State layer");
  assertFeatureCollection(osgof, "OSGOF LGA layer");

  const grid = indexUnique(grid3.features, feature => feature.properties?.statename, "GRID3 State layer");
  const ochaIndex = indexUnique(ocha.features, feature => feature.properties?.adm1_en ?? feature.properties?.adm1_name, "OCHA State layer");
  const osgofGroups = groupOsgof(osgof.features);
  const expected = new Set([
    "abia", "adamawa", "akwa ibom", "anambra", "bauchi", "bayelsa", "benue", "borno",
    "cross river", "delta", "ebonyi", "edo", "ekiti", "enugu", "federal capital territory",
    "gombe", "imo", "jigawa", "kaduna", "kano", "katsina", "kebbi", "kogi", "kwara",
    "lagos", "nasarawa", "niger", "ogun", "ondo", "osun", "oyo", "plateau", "rivers",
    "sokoto", "taraba", "yobe", "zamfara",
  ]);
  for (const [label, inventory] of [["GRID3", grid], ["OCHA", ochaIndex], ["OSGOF", osgofGroups]]) {
    if (inventory.size !== 37 || [...expected].some(key => !inventory.has(key))) {
      throw new Error(label + " does not contain the exact canonical 37-State inventory.");
    }
  }

  const items = [];
  for (const key of [...expected].sort()) {
    const gridFeature = grid.get(key);
    const ochaFeature = ochaIndex.get(key);
    const osgofGroup = osgofGroups.get(key);
    const gridGeometry = geometryToMultiPolygon(gridFeature.geometry, "GRID3 " + key);
    const ochaGeometry = geometryToMultiPolygon(ochaFeature.geometry, "OCHA " + key);
    const osgofParts = osgofGroup.features.map((feature, index) =>
      geometryToMultiPolygon(feature.geometry, "OSGOF " + key + " feature " + index));
    const osgofGeometry = polygonClipping.union(...osgofParts);
    if (!osgofGeometry.length) throw new Error("OSGOF union is empty for " + key + ".");

    items.push({
      state: ochaFeature.properties?.adm1_en ?? ochaFeature.properties?.adm1_name,
      sourceInventory: {
        grid3FeatureCount: 1,
        ochaFeatureCount: 1,
        osgofLgaFeatureCount: osgofGroup.features.length,
        osgofAdm1Code: osgofGroup.code,
        osgofSourceStateLabel: osgofGroup.rawName,
      },
      comparisons: {
        grid3VsOCHA: compareGeometries(gridGeometry, ochaGeometry),
        grid3VsOSGOF: compareGeometries(gridGeometry, osgofGeometry),
        ochaVsOSGOF: compareGeometries(ochaGeometry, osgofGeometry),
      },
      reviewStatus: "PENDING_HUMAN_GEOMETRY_AND_LINEAGE_REVIEW",
    });
  }

  return {
    reportType: "NIGERIA_THREE_SOURCE_STATE_POLYGON_OVERLAY",
    schemaVersion: 1,
    generatedAt,
    outcome: "DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW",
    method: {
      inputCrs: "EPSG:4326",
      analysisCrs: "EPSG:6933",
      overlayEngine: "polygon-clipping 0.15.7 (Martinez-Rueda-Feito polygon boolean operations)",
      geometryPreparation: "OSGOF LGA polygons are unioned by source ADM1 identity; GRID3 and OCHA State geometries are compared as supplied.",
      metrics: [
        "source polygon area",
        "intersection area",
        "union area",
        "symmetric-difference area",
        "left-only and right-only area",
        "intersection-over-union",
        "directional area coverage",
        "polygon and hole component counts",
      ],
      areaMethod: "Shoelace area on EPSG:6933 equal-area projected coordinates; output areas are square kilometres.",
      limitations: [
        "Boolean overlay is a geometric comparison, not an adjudication or determination of legal boundary position.",
        "Source geometry validity, source lineage, temporal alignment and legal authority require separate review.",
        "OSGOF outlines are unioned from LGA polygons; any source defects or gaps in those polygons affect the reconstructed State outline.",
        "Self-crossing rings are interpreted by the clipping engine's non-zero winding rule; results must be treated cautiously until source geometry validity is independently audited.",
        "No source is presumed independent or authoritative.",
      ],
    },
    sourceIndependence: {
      GRID3: "Not established by this report.",
      OCHA: "Not established; lineage may overlap with other administrative boundary products.",
      OSGOF: "Not established; source lineage remains pending documentary verification.",
    },
    counts: { states: items.length, osgofLgaFeatures: osgof.features.length },
    safety: {
      databaseMutationPerformed: false,
      adjudicationRegisterModified: false,
      stateDecisionsChanged: false,
      lgaDecisionsChanged: false,
      mappingsApproved: false,
      canonicalGeographyModified: false,
      serviceZonesModified: false,
    },
    items,
  };
}
