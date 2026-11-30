import polygonClipping from "polygon-clipping";

const R = 6378137;
const X = R * Math.cos(Math.PI / 6);
const Y = R / Math.cos(Math.PI / 6);
const KM2 = 1_000_000;
const normalizeRaw = value => String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("en")
  .replace(/[’‘\x60´]/g, "'").replace(/[‐-‒–—]/g, "-").replace(/\s+/g, " ");
const normalize = value => {
  const key = normalizeRaw(value);
  if (key === "fct" || key === "federal capital territory") return "federal capital territory";
  if (key === "akwa lbom") return "akwa ibom";
  if (key === "nassarawa") return "nasarawa";
  return key;
};
const project = ([lon, lat]) => {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
    throw new Error("Invalid WGS84 coordinate in LGA overlay.");
  }
  const lambda = lon * Math.PI / 180, phi = lat * Math.PI / 180;
  return [X * lambda, Y * Math.sin(phi)];
};
function geometryPolygons(geometry, label) {
  if (!geometry || !["Polygon", "MultiPolygon"].includes(geometry.type)) throw new Error(label + ": unsupported geometry.");
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  if (!polygons.length) throw new Error(label + ": empty geometry.");
  return polygons.map((polygon, pi) => {
    if (!Array.isArray(polygon) || !polygon.length) throw new Error(label + ": polygon has no rings.");
    return polygon.map((ring, ri) => {
      if (!Array.isArray(ring) || ring.length < 4) throw new Error(label + ": ring has fewer than four positions.");
      const points = ring.map(project);
      const first = points[0], last = points[points.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) throw new Error(label + ": unclosed ring.");
      return points;
    });
  });
}
function ringArea(ring) {
  let sum = 0;
  for (let i = 1; i < ring.length; i++) sum += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
  return Math.abs(sum) / 2;
}
function area(multi) {
  return multi.reduce((total, polygon) => total + polygon.reduce((sum, ring, i) => sum + (i === 0 ? 1 : -1) * ringArea(ring), 0), 0);
}
function bounds(multi) {
  const points = multi.flat(2);
  return {
    minX: Math.min(...points.map(p => p[0])), minY: Math.min(...points.map(p => p[1])),
    maxX: Math.max(...points.map(p => p[0])), maxY: Math.max(...points.map(p => p[1])),
  };
}
const intersectsBounds = (a,b) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
function indexFeatures(features, side) {
  const seen = new Set();
  return features.map((feature, index) => {
    if (feature?.type !== "Feature" || !feature.properties) throw new Error(side + ": invalid feature at " + index);
    const p = feature.properties;
    const code = String(p[side === "GRID3" ? "lgacode" : "adm2_pcode"] ?? "").trim();
    const id = String(p[side === "GRID3" ? "uniq_id" : "fid"] ?? feature.id ?? code).trim();
    const name = String((side === "GRID3" ? p.lganame : p.adm2_name ?? p.adm2_en) ?? "").trim();
    const parentCode = String((side === "GRID3" ? p.statecode : p.adm1_pcode) ?? "").trim();
    const parentName = String((side === "GRID3" ? p.statename : p.adm1_name ?? p.adm1_en) ?? "").trim();
    if (!id || !code || !name || !parentCode || !parentName) throw new Error(side + ": incomplete LGA identity at " + index + " (id=" + Boolean(id) + ", code=" + Boolean(code) + ", name=" + Boolean(name) + ", parentCode=" + Boolean(parentCode) + ", parentName=" + Boolean(parentName) + "; availableProperties=" + Object.keys(p).sort().join(",") + ").");
    if (seen.has(code)) throw new Error(side + ": duplicate LGA code " + code);
    seen.add(code);
    const geometry = geometryPolygons(feature.geometry, side + " " + code);
    const a = area(geometry);
    if (!(a > 0) || !Number.isFinite(a)) throw new Error(side + ": invalid projected area for " + code);
    return { side, id, code, name, parentCode, parentName, parentKey: normalize(parentName), nameKey: normalize(name), geometry, area: a, bounds: bounds(geometry) };
  });
}
function candidate(left, right, intersectionArea) {
  const union = left.area + right.area - intersectionArea;
  return {
    grid3_lga: left.name, grid3_lgacode: left.code, grid3_state: left.parentName,
    ocha_lga: right.name, ocha_pcode: right.code, ocha_state: right.parentName,
    intersectionAreaKm2: intersectionArea / KM2,
    grid3AreaKm2: left.area / KM2, ochaAreaKm2: right.area / KM2,
    iou: union > 0 ? intersectionArea / union : 0,
    grid3AreaCoveredByOcha: intersectionArea / left.area,
    ochaAreaCoveredByGrid3: intersectionArea / right.area,
  };
}
function bestBy(rows, keyField, scoreField, tieField) {
  const map = new Map();
  for (const row of rows) {
    const key = row[keyField], previous = map.get(key);
    if (!previous || row[scoreField] > previous[scoreField] ||
        (row[scoreField] === previous[scoreField] && row[tieField] < previous[tieField])) map.set(key, row);
  }
  return map;
}
export function buildNigeriaLgaSpatialOverlay({ grid3, ocha, generatedAt = new Date().toISOString() }) {
  if (grid3?.type !== "FeatureCollection" || !Array.isArray(grid3.features) ||
      ocha?.type !== "FeatureCollection" || !Array.isArray(ocha.features)) throw new Error("Both inputs must be GeoJSON FeatureCollections.");
  if (grid3.features.length !== 774 || ocha.features.length !== 774) throw new Error("Expected exactly 774 LGA features per source.");
  const left = indexFeatures(grid3.features, "GRID3"), right = indexFeatures(ocha.features, "OCHA");
  const rightByParent = new Map();
  for (const feature of right) rightByParent.set(feature.parentKey, [...(rightByParent.get(feature.parentKey) ?? []), feature]);
  const rows = [];
  let bboxPairs = 0, overlayPairs = 0;
  for (const a of left) {
    for (const b of rightByParent.get(a.parentKey) ?? []) {
      if (!intersectsBounds(a.bounds, b.bounds)) continue;
      bboxPairs++;
      let intersection;
      try { intersection = polygonClipping.intersection(a.geometry, b.geometry); }
      catch (error) { throw new Error("Polygon overlay failed for " + a.code + " / " + b.code + ": " + error.message); }
      const intersectionArea = area(intersection);
      if (intersectionArea > 0) { overlayPairs++; rows.push(candidate(a, b, intersectionArea)); }
    }
  }
  const gridBest = bestBy(rows, "grid3_lgacode", "iou", "ocha_pcode");
  const ochaBest = bestBy(rows, "ocha_pcode", "iou", "grid3_lgacode");
  const highestGrid3 = left.map(a => {
    const match = gridBest.get(a.code);
    return match ? { ...match, candidateDirection: "GRID3_TO_OCHA" } : {
      grid3_lga:a.name, grid3_lgacode:a.code, grid3_state:a.parentName, ocha_lga:null, ocha_pcode:null,
      ocha_state:null, intersectionAreaKm2:0, grid3AreaKm2:a.area/KM2, ochaAreaKm2:0, iou:0,
      grid3AreaCoveredByOcha:0, ochaAreaCoveredByGrid3:0, candidateDirection:"GRID3_TO_OCHA", noPositiveAreaIntersection:true,
    };
  });
  const highestOcha = right.map(b => {
    const match = ochaBest.get(b.code);
    return match ? { ...match, candidateDirection: "OCHA_TO_GRID3" } : {
      grid3_lga:null, grid3_lgacode:null, grid3_state:null, ocha_lga:b.name, ocha_pcode:b.code,
      ocha_state:b.parentName, intersectionAreaKm2:0, grid3AreaKm2:0, ochaAreaKm2:b.area/KM2, iou:0,
      grid3AreaCoveredByOcha:0, ochaAreaCoveredByGrid3:0, candidateDirection:"OCHA_TO_GRID3", noPositiveAreaIntersection:true,
    };
  });
  const exactNamePairRows = [];
  const leftNames = new Map(), rightNames = new Map();
  for (const a of left) leftNames.set(a.parentKey + "|" + a.nameKey, [...(leftNames.get(a.parentKey + "|" + a.nameKey) ?? []), a]);
  for (const b of right) rightNames.set(b.parentKey + "|" + b.nameKey, [...(rightNames.get(b.parentKey + "|" + b.nameKey) ?? []), b]);
  for (const [key, as] of leftNames) {
    const bs = rightNames.get(key) ?? [];
    if (as.length !== 1 || bs.length !== 1) continue;
    const row = rows.find(r => r.grid3_lgacode === as[0].code && r.ocha_pcode === bs[0].code);
    exactNamePairRows.push(row ? { ...row, pairingBasis:"UNIQUE_NORMALIZED_PARENT_AND_LGA_NAME" } : {
      grid3_lga:as[0].name, grid3_lgacode:as[0].code, grid3_state:as[0].parentName,
      ocha_lga:bs[0].name, ocha_pcode:bs[0].code, ocha_state:bs[0].parentName,
      intersectionAreaKm2:0, grid3AreaKm2:as[0].area/KM2, ochaAreaKm2:bs[0].area/KM2,
      iou:0, grid3AreaCoveredByOcha:0, ochaAreaCoveredByGrid3:0, pairingBasis:"UNIQUE_NORMALIZED_PARENT_AND_LGA_NAME",
      noPositiveAreaIntersection:true,
    });
  }
  const reciprocalDifferentNamePairs = [];
  for (const row of highestGrid3) {
    if (!row.ocha_pcode || normalize(row.grid3_lga) === normalize(row.ocha_lga)) continue;
    const reverse = ochaBest.get(row.ocha_pcode);
    if (reverse?.grid3_lgacode === row.grid3_lgacode) reciprocalDifferentNamePairs.push({ ...row, reciprocal:true,
      interpretation:"Reciprocal highest-overlap candidate with different labels; research lead only, not an identity assertion." });
  }
  return {
    reportType:"NIGERIA_GRID3_OCHA_LGA_POLYGON_OVERLAY_AUDIT", schemaVersion:1, generatedAt,
    outcome:"DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW",
    method:{inputCrs:"EPSG:4326",analysisCrs:"EPSG:6933",overlay:"polygon-clipping intersection on projected polygon and multipolygon coordinates",
      pairingScope:"Within normalized parent-State names only",ranking:"Intersection-over-union; ties resolved by the opposite-source LGA code (OCHA P-code for GRID3-to-OCHA and GRID3 LGA code for OCHA-to-GRID3)",
      identityWarning:"Overlap scores are research screening signals only; they do not establish administrative identity, legal boundary validity, or operational service-zone coverage."},
    counts:{grid3Lgas:left.length,ochaLgas:right.length,boundingBoxCandidatePairs:bboxPairs,positiveAreaOverlayPairs:overlayPairs,
      exactNormalizedParentAndNamePairs:exactNamePairRows.length,grid3FeaturesWithCandidate:highestGrid3.filter(r=>r.ocha_pcode).length,
      ochaFeaturesWithCandidate:highestOcha.filter(r=>r.grid3_lgacode).length,reciprocalDifferentNamePairs:reciprocalDifferentNamePairs.length},
    sourceInventory:{grid3:{featureCount:left.length},ocha:{featureCount:right.length}},
    exactNamePairRows,highestOverlapCandidateRows:highestGrid3,highestOverlapCandidateRowsOcha:highestOcha,
    // Full positive-area intersections are retained for human review exports. These are
    // candidate overlaps only; they must never be materialized as identity approvals.
    positiveAreaCandidateRows: rows,
    reciprocalDifferentNamePairs,
    safety:{databaseMutationPerformed:false,adjudicationRegisterModified:false,mappingsApproved:false,canonicalGeographyModified:false,serviceZonesModified:false},
  };
}



function normalizeCrossSourceLgaName(value) {
  const key = normalizeRaw(value).replace(/[-\s]+/g, " ");
  const aliases = {
    "ayedade": "aiyedade",
    "aiyedade": "aiyedade",
    "ayedire": "aiyedire",
    "aiyedire": "aiyedire",
    "atakumosa east": "atakunmosa east",
    "atakunmosa east": "atakunmosa east",
    "atakumosa west": "atakunmosa west",
    "atakunmosa west": "atakunmosa west",
  };
  return aliases[key] ?? key;
}

function sourcePartitionSummary(features, stateFeature, side) {
  const stateGeometry = geometryPolygons(stateFeature.geometry, side + " Osun state");
  const geometries = features.map(feature => feature.geometry);
  const union = polygonClipping.union(...geometries);
  const stateArea = area(stateGeometry);
  const unionArea = area(union);
  const stateMinusLgas = polygonClipping.difference(stateGeometry, union);
  const lgasOutsideState = polygonClipping.difference(union, stateGeometry);
  let pairCount = 0, pairwiseOverlapAreaSum = 0;
  const overlaps = [];
  for (let i = 0; i < features.length; i++) {
    for (let j = i + 1; j < features.length; j++) {
      if (!intersectsBounds(features[i].bounds, features[j].bounds)) continue;
      const intersectionArea = area(polygonClipping.intersection(features[i].geometry, features[j].geometry));
      if (intersectionArea > 1) {
        pairCount++;
        pairwiseOverlapAreaSum += intersectionArea;
        overlaps.push({
          featureA: { name: features[i].name, code: features[i].code },
          featureB: { name: features[j].name, code: features[j].code },
          overlapAreaKm2: intersectionArea / KM2,
        });
      }
    }
  }
  return {
    source: side,
    lgaFeatureCount: features.length,
    stateAreaKm2: stateArea / KM2,
    lgaAreaSumBeforeUnionKm2: features.reduce((sum, feature) => sum + feature.area, 0) / KM2,
    lgaUnionAreaKm2: unionArea / KM2,
    stateMinusLgaUnionAreaKm2: area(stateMinusLgas) / KM2,
    lgaUnionOutsideStateAreaKm2: area(lgasOutsideState) / KM2,
    pairwisePositiveAreaOverlapCount: pairCount,
    pairwiseOverlapAreaSumKm2: pairwiseOverlapAreaSum / KM2,
    pairwiseOverlaps: overlaps,
    interpretation: "Source-internal partition diagnostics only; not a legal boundary or identity determination.",
  };
}

function crossSourceAllocationRows(left, right, leftLabel, rightLabel) {
  return left.map(a => {
    const intersections = [];
    for (const b of right) {
      if (!intersectsBounds(a.bounds, b.bounds)) continue;
      const intersectionArea = area(polygonClipping.intersection(a.geometry, b.geometry));
      if (intersectionArea > 100_000) intersections.push({
        otherLga: b.name,
        otherCode: b.code,
        intersectionAreaKm2: intersectionArea / KM2,
        percentOfSourceLgaArea: intersectionArea / a.area * 100,
        sameNormalizedName: normalizeCrossSourceLgaName(a.name) === normalizeCrossSourceLgaName(b.name),
      });
    }
    intersections.sort((x, y) => y.intersectionAreaKm2 - x.intersectionAreaKm2 || x.otherCode.localeCompare(y.otherCode));
    const sameName = intersections.filter(row => row.sameNormalizedName);
    const otherNames = intersections.filter(row => !row.sameNormalizedName);
    const totalIntersectionArea = intersections.reduce((sum, row) => sum + row.intersectionAreaKm2, 0);
    return {
      source: leftLabel,
      lga: a.name,
      sourceCode: a.code,
      sourceAreaKm2: a.area / KM2,
      sameNameIntersectionAreaKm2: sameName.reduce((sum, row) => sum + row.intersectionAreaKm2, 0),
      sameNameCoveragePercent: sameName.reduce((sum, row) => sum + row.percentOfSourceLgaArea, 0),
      otherNameIntersectionAreaKm2: otherNames.reduce((sum, row) => sum + row.intersectionAreaKm2, 0),
      otherNameCoveragePercent: otherNames.reduce((sum, row) => sum + row.percentOfSourceLgaArea, 0),
      totalIntersectionCoveragePercent: totalIntersectionArea / (a.area / KM2) * 100,
      highestOverlapCandidates: intersections.slice(0, 5),
      interpretation: "Cross-source overlap assigned to differently named polygons is a neighbour-allocation lead, not proof of an identity swap.",
    };
  });
}

export function buildOsunNeighbourPartitionAudit({ grid3, ocha, grid3States, ochaStates, generatedAt = new Date().toISOString() }) {
  const inputs = [grid3, ocha, grid3States, ochaStates];
  if (inputs.some(value => value?.type !== "FeatureCollection" || !Array.isArray(value.features))) {
    throw new Error("All four inputs must be GeoJSON FeatureCollections.");
  }
  const grid3Features = indexFeatures(grid3.features.filter(f => normalize(f.properties?.statename) === "osun"), "GRID3");
  const ochaFeatures = indexFeatures(ocha.features.filter(f => normalize(f.properties?.adm1_name ?? f.properties?.adm1_en) === "osun"), "OCHA");
  if (grid3Features.length !== 30 || ochaFeatures.length !== 30) {
    throw new Error("Expected exactly 30 Osun LGA features from each source.");
  }
  const grid3StateFeature = grid3States.features.find(f => normalize(f.properties?.statename) === "osun");
  const ochaStateFeature = ochaStates.features.find(f => normalize(f.properties?.adm1_name ?? f.properties?.adm1_en) === "osun");
  if (!grid3StateFeature || !ochaStateFeature) throw new Error("Could not identify Osun parent-state polygons in both sources.");
  const grid3Partition = sourcePartitionSummary(grid3Features, grid3StateFeature, "GRID3");
  const ochaPartition = sourcePartitionSummary(ochaFeatures, ochaStateFeature, "OCHA");
  const grid3StateGeometry = geometryPolygons(grid3StateFeature.geometry, "GRID3 Osun state comparison");
  const ochaStateGeometry = geometryPolygons(ochaStateFeature.geometry, "OCHA Osun state comparison");
  const stateIntersectionArea = area(polygonClipping.intersection(grid3StateGeometry, ochaStateGeometry));
  const stateUnionArea = grid3Partition.stateAreaKm2 * KM2 + ochaPartition.stateAreaKm2 * KM2 - stateIntersectionArea;
  const crossSourceStateComparison = {
    grid3StateAreaKm2: grid3Partition.stateAreaKm2,
    ochaStateAreaKm2: ochaPartition.stateAreaKm2,
    intersectionAreaKm2: stateIntersectionArea / KM2,
    grid3StateAreaCoveredByOchaPercent: stateIntersectionArea / (grid3Partition.stateAreaKm2 * KM2) * 100,
    ochaStateAreaCoveredByGrid3Percent: stateIntersectionArea / (ochaPartition.stateAreaKm2 * KM2) * 100,
    intersectionOverUnion: stateUnionArea > 0 ? stateIntersectionArea / stateUnionArea : 0,
    ochaMinusGrid3AreaKm2: ochaPartition.stateAreaKm2 - grid3Partition.stateAreaKm2,
  };
  const grid3ToOcha = crossSourceAllocationRows(grid3Features, ochaFeatures, "GRID3", "OCHA");
  const ochaToGrid3 = crossSourceAllocationRows(ochaFeatures, grid3Features, "OCHA", "GRID3");
  const summarizeAllocation = rows => {
    const sortedSameNameCoverage = rows.map(row => row.sameNameCoveragePercent).sort((a,b)=>a-b);
    const middle = Math.floor(sortedSameNameCoverage.length / 2);
    const medianSameNameCoveragePercent = sortedSameNameCoverage.length % 2
      ? sortedSameNameCoverage[middle]
      : (sortedSameNameCoverage[middle - 1] + sortedSameNameCoverage[middle]) / 2;
    return {
    medianSameNameCoveragePercent,
    lgasWithSameNameCoverageBelow50Percent: rows.filter(row => row.sameNameCoveragePercent < 50).length,
    lgasWithSameNameCoverageBelow75Percent: rows.filter(row => row.sameNameCoveragePercent < 75).length,
    lgasWithOtherNameCoverageAbove5Percent: rows.filter(row => row.otherNameCoveragePercent > 5).length,
    lgasWithOtherNameCoverageAbove25Percent: rows.filter(row => row.otherNameCoveragePercent > 25).length,
    };
  };
  const rankOtherNameRows = rows => rows.map(row => ({
    lga: row.lga,
    sourceCode: row.sourceCode,
    otherNameCoveragePercent: row.otherNameCoveragePercent,
    candidates: row.highestOverlapCandidates.filter(candidate => !candidate.sameNormalizedName).slice(0, 3),
  })).filter(row => row.candidates.some(candidate => candidate.intersectionAreaKm2 > 0.1));
  return {
    reportType: "NIGERIA_OSUN_GRID3_OCHA_NEIGHBOUR_PARTITION_AUDIT",
    schemaVersion: 1,
    generatedAt,
    outcome: "DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW",
    method: {
      inputCrs: "EPSG:4326",
      analysisCrs: "EPSG:6933",
      minimumReportedWithinSourceOverlapAreaSquareMeters: 1,
      minimumReportedCrossSourceIntersectionAreaSquareMeters: 100_000,
      sourcePartition: "Union each source's 30 Osun LGA polygons and compare with that same source's Osun state polygon; calculate within-source positive-area overlaps.",
      crossSourceAllocation: "For each LGA, intersect against every LGA in the other source; report same-name and differently named overlap separately in both directions. Textual comparison normalizes case, whitespace and hyphen separators, and explicitly treats Aiyedade/Ayedade, Aiyedire/Ayedire, and Atakunmosa/Atakumosa East/West as spelling variants. This is screening normalization only, not an identity decision.",
      identityWarning: "Area transferred to a differently named neighbour is a research lead only; it does not establish legal identity or authorize a crosswalk.",
    },
    counts: {
      grid3OsunLgas: grid3Features.length,
      ochaOsunLgas: ochaFeatures.length,
      grid3WithinSourceOverlapPairs: grid3Partition.pairwisePositiveAreaOverlapCount,
      ochaWithinSourceOverlapPairs: ochaPartition.pairwisePositiveAreaOverlapCount,
      grid3LgasWithOtherNameOchaOverlap: grid3ToOcha.filter(row => row.otherNameIntersectionAreaKm2 > 0.1).length,
      ochaLgasWithOtherNameGrid3Overlap: ochaToGrid3.filter(row => row.otherNameIntersectionAreaKm2 > 0.1).length,
    },
    sourcePartitions: { grid3: grid3Partition, ocha: ochaPartition },
    crossSourceStateComparison,
    crossSourceSummary: {
      grid3ToOcha: summarizeAllocation(grid3ToOcha),
      ochaToGrid3: summarizeAllocation(ochaToGrid3),
    },
    crossSourceAllocation: { grid3ToOcha, ochaToGrid3 },
    strongestOtherNameAllocationLeads: {
      grid3ToOcha: rankOtherNameRows(grid3ToOcha).sort((a,b) => b.otherNameCoveragePercent - a.otherNameCoveragePercent),
      ochaToGrid3: rankOtherNameRows(ochaToGrid3).sort((a,b) => b.otherNameCoveragePercent - a.otherNameCoveragePercent),
    },
    safety: {
      databaseMutationPerformed: false,
      mappingsApproved: false,
      canonicalGeographyModified: false,
      serviceZonesModified: false,
    },
  };
}
