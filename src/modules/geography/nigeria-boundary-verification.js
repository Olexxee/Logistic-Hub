const normalize = value => String(value ?? "")
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .trim()
  .replace(/&/g, "and")
  .replace(/[^a-z0-9]+/gi, " ")
  .replace(/\s+/g, " ")
  .toLocaleLowerCase("en");

const FCT_NAMES = new Set(["fct", "fct abuja", "federal capital territory"]);

function featureProperties(feature) {
  return feature?.properties && typeof feature.properties === "object" ? feature.properties : {};
}

function firstProperty(properties, names) {
  for (const name of names) {
    const value = properties[name];
    if (value !== null && value !== undefined && String(value).trim()) return String(value).trim();
  }
  return null;
}

function geometryIssues(geometry, label) {
  const issues = [];
  if (!geometry || !["Polygon", "MultiPolygon"].includes(geometry.type) || !Array.isArray(geometry.coordinates)) {
    return [`${label}: expected a GeoJSON Polygon or MultiPolygon geometry.`];
  }
  let positions = 0;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  if (!polygons.length) return [`${label}: geometry has no polygons.`];
  for (let polygonIndex = 0; polygonIndex < polygons.length; polygonIndex += 1) {
    const rings = polygons[polygonIndex];
    if (!Array.isArray(rings) || !rings.length) {
      issues.push(`${label}: polygon ${polygonIndex} has no exterior ring.`);
      continue;
    }
    for (let ringIndex = 0; ringIndex < rings.length; ringIndex += 1) {
      const ring = rings[ringIndex];
      if (!Array.isArray(ring) || ring.length < 4) {
        issues.push(`${label}: polygon ${polygonIndex} ring ${ringIndex} has fewer than four positions.`);
        continue;
      }
      let area = 0;
      for (let i = 0; i < ring.length; i += 1) {
        const point = ring[i];
        positions += 1;
        if (!Array.isArray(point) || point.length < 2 ||
            !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
            point[0] < -180 || point[0] > 180 || point[1] < -90 || point[1] > 90) {
          issues.push(`${label}: polygon ${polygonIndex} ring ${ringIndex} contains an invalid WGS84 position.`);
          break;
        }
        if (i > 0) area += ring[i - 1][0] * point[1] - point[0] * ring[i - 1][1];
      }
      const first = ring[0], last = ring[ring.length - 1];
      if (Array.isArray(first) && Array.isArray(last) && (first[0] !== last[0] || first[1] !== last[1])) {
        issues.push(`${label}: polygon ${polygonIndex} ring ${ringIndex} is not closed.`);
      }
      if (Math.abs(area) < 1e-12) issues.push(`${label}: polygon ${polygonIndex} ring ${ringIndex} has zero area.`);
    }
  }
  if (positions > 100000) issues.push(`${label}: geometry exceeds the 100,000-position safety limit.`);
  return issues;
}

function duplicateValues(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const value = key(row);
    if (!value) continue;
    groups.set(value, [...(groups.get(value) ?? []), row]);
  }
  return [...groups.entries()].filter(([, values]) => values.length > 1);
}

function normalizeState(value) {\n  const key = normalize(value);\n  return FCT_NAMES.has(key) ? "federal capital territory" : key;\n}\n\nfunction isFct(value) {\n  return FCT_NAMES.has(normalize(value));\n}

export function buildNigeriaBoundaryVerificationReport({
  countries = [], states = [], lgas = [], stateFeatureCollection, lgaFeatureCollection,
  source, expectedStates = 37, expectedLgas = 774,
}) {
  const issues = [];
  const warnings = [];
  const stateFeatures = stateFeatureCollection?.features ?? [];
  const lgaFeatures = lgaFeatureCollection?.features ?? [];
  const nigeria = countries.filter(row => row.code === "NG" || normalize(row.name) === "nigeria");
  if (nigeria.length !== 1) issues.push({ code: "NIGERIA_COUNTRY_NOT_UNIQUE", actual: nigeria.length });
  const country = nigeria[0] ?? null;
  const countryStates = country ? states.filter(row => row.countryId === country.id) : [];
  if (stateFeatures.length !== expectedStates) issues.push({ code: "SOURCE_STATE_FEATURE_COUNT", expected: expectedStates, actual: stateFeatures.length });
  if (lgaFeatures.length !== expectedLgas) issues.push({ code: "SOURCE_LGA_FEATURE_COUNT", expected: expectedLgas, actual: lgaFeatures.length });
  if (countryStates.length !== expectedStates) issues.push({ code: "DATABASE_STATE_COUNT", expected: expectedStates, actual: countryStates.length });
  const countryLgas = lgas.filter(row => countryStates.some(state => state.id === row.stateId));
  if (countryLgas.length !== expectedLgas) issues.push({ code: "DATABASE_LGA_COUNT", expected: expectedLgas, actual: countryLgas.length });

  const stateFeatureMatches = new Map();
  for (const feature of stateFeatures) {
    const properties = featureProperties(feature);
    const sourceName = firstProperty(properties, ["statename", "state_name", "shapeName", "NAME_1", "name"]);
    const key = normalizeState(sourceName);
    if (!key) {
      issues.push({ code: "SOURCE_STATE_NAME_MISSING" });
      continue;
    }
    stateFeatureMatches.set(key, [...(stateFeatureMatches.get(key) ?? []), feature]);
    for (const message of geometryIssues(feature.geometry, `state ${sourceName}`)) issues.push({ code: "INVALID_STATE_GEOMETRY", feature: sourceName, message });
  }

  const matchedStateIds = new Set();
  const stateMap = new Map();
  for (const state of countryStates) {
    const key = normalizeState(state.name);
    const candidates = stateFeatureMatches.get(key) ?? [];
    if (candidates.length !== 1) {
      issues.push({ code: candidates.length ? "AMBIGUOUS_STATE_FEATURE" : "STATE_FEATURE_MISSING", state: state.name, matches: candidates.length });
      continue;
    }
    matchedStateIds.add(state.id);
    stateMap.set(key, state);
  }
  for (const [key, features] of stateFeatureMatches) {
    if (features.length > 1) issues.push({ code: "DUPLICATE_SOURCE_STATE_FEATURE", state: key, count: features.length });
    if (!countryStates.some(state => normalizeState(state.name) === key)) {
      const name = firstProperty(featureProperties(features[0]), ["statename", "state_name", "shapeName", "NAME_1", "name"]);
      issues.push({ code: "UNMATCHED_SOURCE_STATE_FEATURE", state: name });
    }
  }

  const dbLgaByParentAndName = new Map();
  for (const lga of countryLgas) {
    const state = countryStates.find(row => row.id === lga.stateId);
    if (!state) continue;
    const key = `${normalizeState(state.name)}|${normalize(lga.name)}`;
    dbLgaByParentAndName.set(key, [...(dbLgaByParentAndName.get(key) ?? []), lga]);
  }
  const sourceLgaKeys = new Map();
  const matchedLgaIds = new Set();
  const fctSourceCount = { actual: 0 };
  for (const feature of lgaFeatures) {
    const properties = featureProperties(feature);
    const lgaName = firstProperty(properties, ["lganame", "lga_name", "shapeName", "NAME_2", "name"]);
    const stateName = firstProperty(properties, ["statename", "state_name", "shapeGroupName", "NAME_1"]);
    if (isFct(stateName)) fctSourceCount.actual += 1;
    if (!lgaName || !stateName) {
      issues.push({ code: "SOURCE_LGA_IDENTITY_MISSING", lga: lgaName, state: stateName });
      continue;
    }
    const key = `${normalizeState(stateName)}|${normalize(lgaName)}`;
    sourceLgaKeys.set(key, [...(sourceLgaKeys.get(key) ?? []), feature]);
    const dbMatches = dbLgaByParentAndName.get(key) ?? [];
    if (dbMatches.length !== 1) {
      issues.push({ code: dbMatches.length ? "AMBIGUOUS_DATABASE_LGA_MATCH" : "UNMATCHED_SOURCE_LGA_FEATURE", state: stateName, lga: lgaName, matches: dbMatches.length });
    } else {
      matchedLgaIds.add(dbMatches[0].id);
    }
    for (const message of geometryIssues(feature.geometry, `LGA ${stateName}/${lgaName}`)) {
      issues.push({ code: "INVALID_LGA_GEOMETRY", state: stateName, lga: lgaName, message });
    }
  }
  for (const [key, features] of sourceLgaKeys) {
    if (features.length > 1) issues.push({ code: "DUPLICATE_SOURCE_LGA_FEATURE", key, count: features.length });
  }
  for (const [key, matches] of dbLgaByParentAndName) {
    if (matches.length > 1) issues.push({ code: "DUPLICATE_DATABASE_LGA_IDENTITY", key, count: matches.length });
    if (!sourceLgaKeys.has(key)) issues.push({ code: "DATABASE_LGA_WITHOUT_SOURCE_FEATURE", stateId: matches[0]?.stateId, lga: matches[0]?.name });
  }
  if (fctSourceCount.actual !== 6) {
    issues.push({ code: "SOURCE_FCT_AREA_COUNCIL_COUNT", expected: 6, actual: fctSourceCount.actual });
  }

  for (const feature of lgaFeatures) {
    const properties = featureProperties(feature);
    const sourceName = firstProperty(properties, ["lganame", "lga_name", "shapeName", "NAME_2", "name"]);
    const sourceCode = firstProperty(properties, ["lgacode", "lga_code", "amapcode"]);
    if (!sourceCode) warnings.push({ code: "SOURCE_LGA_CODE_MISSING", lga: sourceName });
  }

  return {
    reportType: "NIGERIA_ADMINISTRATIVE_BOUNDARY_VERIFICATION",
    generatedAt: new Date().toISOString(),
    source,
    outcome: issues.length ? "REVIEW_REQUIRED" : "IDENTITIES_AND_GEOMETRY_STRUCTURE_MATCHED",
    scope: {
      databaseMutationPerformed: false,
      existingAdministrativeRecordIdsPreserved: true,
      geometryTopologyValidated: false,
      geometryTopologyNote: "This audit checks GeoJSON structure, WGS84 coordinate ranges, ring closure and non-zero ring area. It does not certify self-intersection, polygon validity, cross-layer nesting or legal boundary status.",
      operationalServiceZonesModified: false,
      legalBoundaryStatus: "NOT_CERTIFIED",
    },
    counts: {
      expectedStates, sourceStates: stateFeatures.length, databaseStates: countryStates.length, matchedStates: matchedStateIds.size,
      expectedLgas, sourceLgas: lgaFeatures.length, databaseLgas: countryLgas.length, matchedLgas: matchedLgaIds.size,
      sourceFctAreaCouncils: fctSourceCount.actual,
    },
    issues,
    warnings,
  };
}

export { normalizeNigeriaBoundaryName as normalize };
