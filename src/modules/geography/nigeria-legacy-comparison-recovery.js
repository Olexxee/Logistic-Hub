const EXPECTED_GRID3_HASHES = Object.freeze({
  states: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
  lgas: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
});

const normalize = value => String(value ?? "")
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .trim()
  .replace(/&/g, "and")
  .replace(/[^a-z0-9]+/gi, " ")
  .replace(/\s+/g, " ")
  .toLocaleLowerCase("en");

const FCT_NAMES = new Set(["fct", "fct abuja", "federal capital territory"]);
const normalizeState = value => {
  const key = normalize(value);
  return FCT_NAMES.has(key) ? "federal capital territory" : key;
};
const properties = feature => feature?.properties && typeof feature.properties === "object" ? feature.properties : {};
const first = (object, keys) => {
  for (const key of keys) {
    const value = object[key];
    if (value !== null && value !== undefined && String(value).trim()) return String(value).trim();
  }
  return null;
};
const sourceFeatureId = feature => first(properties(feature), ["uniq_id", "FID", "OBJECTID"]);
const stateCode = feature => first(properties(feature), ["statecode", "state_code"]);
const lgaCode = feature => first(properties(feature), ["lgacode", "lga_code"]);
const stateName = feature => first(properties(feature), ["statename", "state_name", "shapeName", "NAME_1", "name"]);
const lgaName = feature => first(properties(feature), ["lganame", "lga_name", "shapeName", "NAME_2", "name"]);
const parentName = feature => first(properties(feature), ["statename", "state_name", "shapeGroupName", "NAME_1"]);
const parentCode = feature => first(properties(feature), ["statecode", "state_code"]);

function group(rows, keyOf) {
  const result = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    result.set(key, [...(result.get(key) ?? []), row]);
  }
  return result;
}

/**
 * Reconstructs the old verifier's name-based comparison as explicitly
 * UNVERIFIED candidates. This output is not a crosswalk and cannot be
 * consumed as approved identity evidence.
 */
export function buildLegacyNigeriaComparisonRecovery({
  stateFeatureCollection,
  lgaFeatureCollection,
  manifest,
  countries,
  states,
  lgas,
  expectedHashes = EXPECTED_GRID3_HASHES,
}) {
  const findings = [];
  const actualHashes = {
    states: manifest?.files?.states?.sha256 ?? null,
    lgas: manifest?.files?.lgas?.sha256 ?? null,
  };

  for (const level of ["states", "lgas"]) {
    if (actualHashes[level] !== expectedHashes[level]) {
      findings.push({
        code: "HISTORICAL_SOURCE_SNAPSHOT_MISMATCH",
        level,
        expected: expectedHashes[level],
        actual: actualHashes[level],
      });
    }
  }
  if (stateFeatureCollection?.type !== "FeatureCollection" || !Array.isArray(stateFeatureCollection.features)) {
    findings.push({ code: "STATE_FEATURE_COLLECTION_INVALID" });
  }
  if (lgaFeatureCollection?.type !== "FeatureCollection" || !Array.isArray(lgaFeatureCollection.features)) {
    findings.push({ code: "LGA_FEATURE_COLLECTION_INVALID" });
  }

  const nigeria = (countries ?? []).filter(row => row.code === "NG" || normalize(row.name) === "nigeria");
  if (nigeria.length !== 1) findings.push({ code: "NIGERIA_COUNTRY_NOT_UNIQUE", count: nigeria.length });
  const country = nigeria[0] ?? null;
  const canonicalStates = country ? (states ?? []).filter(row => row.countryId === country.id) : [];
  const canonicalLgas = (lgas ?? []).filter(row => canonicalStates.some(state => state.id === row.stateId));
  const sourceStates = stateFeatureCollection?.features ?? [];
  const sourceLgas = lgaFeatureCollection?.features ?? [];

  const sourceStateGroups = group(sourceStates, feature => normalizeState(stateName(feature)));
  const sourceStateIdGroups = group(sourceStates, feature => sourceFeatureId(feature) ?? "__MISSING_ID__");
  for (const [id, matches] of sourceStateIdGroups) {
    if (id === "__MISSING_ID__" || matches.length > 1) findings.push({
      code: id === "__MISSING_ID__" ? "SOURCE_STATE_FEATURE_ID_MISSING" : "SOURCE_STATE_FEATURE_ID_DUPLICATE",
      sourceFeatureId: id === "__MISSING_ID__" ? null : id,
      count: matches.length,
    });
  }
  const canonicalStateGroups = group(canonicalStates, state => normalizeState(state.name));
  const stateRows = [];
  const matchedCanonicalStateIds = new Set();

  for (const feature of sourceStates) {
    const name = stateName(feature);
    const key = normalizeState(name);
    const sourceMatches = sourceStateGroups.get(key) ?? [];
    const canonicalMatches = canonicalStateGroups.get(key) ?? [];
    const id = sourceFeatureId(feature);
    const unique = Boolean(key && id) && sourceStateIdGroups.get(id)?.length === 1 && sourceMatches.length === 1 && canonicalMatches.length === 1;
    if (unique) matchedCanonicalStateIds.add(canonicalMatches[0].id);
    else findings.push({
      code: sourceMatches.length > 1 ? "AMBIGUOUS_SOURCE_STATE_NAME" :
        canonicalMatches.length > 1 ? "AMBIGUOUS_CANONICAL_STATE_NAME" : "UNMATCHED_STATE_NAME",
      sourceName: name,
      sourceFeatureId: sourceFeatureId(feature),
      sourceMatches: sourceMatches.length,
      canonicalMatches: canonicalMatches.length,
    });
    stateRows.push({
      level: "STATE",
      sourceFeatureId: sourceFeatureId(feature),
      sourceName: name,
      sourceCode: stateCode(feature),
      canonicalRecordId: unique ? canonicalMatches[0].id : null,
      canonicalCode: unique ? canonicalMatches[0].code ?? null : null,
      canonicalName: unique ? canonicalMatches[0].name : null,
      status: unique ? "LEGACY_NAME_MATCH_UNVERIFIED" : "UNRESOLVED",
      matchingRule: "NORMALIZED_NAME_ONLY",
    });
  }

  const canonicalStateById = new Map(canonicalStates.map(state => [state.id, state]));
  const sourceStateByCode = group(sourceStates, stateCode);
  const canonicalLgaGroups = group(canonicalLgas, lga => {
    const parent = canonicalStateById.get(lga.stateId);
    return parent ? `${normalizeState(parent.name)}|${normalize(lga.name)}` : "";
  });
  const canonicalLgaNameGroups = group(canonicalLgas, lga => normalize(lga.name));
  const sourceLgaGroups = group(sourceLgas, feature => `${normalizeState(parentName(feature))}|${normalize(lgaName(feature))}`);
  const sourceLgaIdGroups = group(sourceLgas, feature => sourceFeatureId(feature) ?? "__MISSING_ID__");
  for (const [id, matches] of sourceLgaIdGroups) {
    if (id === "__MISSING_ID__" || matches.length > 1) findings.push({
      code: id === "__MISSING_ID__" ? "SOURCE_LGA_FEATURE_ID_MISSING" : "SOURCE_LGA_FEATURE_ID_DUPLICATE",
      sourceFeatureId: id === "__MISSING_ID__" ? null : id,
      count: matches.length,
    });
  }
  const lgaRows = [];
  const matchedCanonicalLgaIds = new Set();

  for (const feature of sourceLgas) {
    const name = lgaName(feature);
    const parent = parentName(feature);
    const sourceParentCode = parentCode(feature);
    const sourceParentMatches = sourceStateByCode.get(sourceParentCode) ?? [];
    const sourceParentFeature = sourceParentMatches.length === 1 ? sourceParentMatches[0] : null;
    const key = `${normalizeState(parent)}|${normalize(name)}`;
    const sourceMatches = sourceLgaGroups.get(key) ?? [];
    const canonicalMatches = canonicalLgaGroups.get(key) ?? [];
    const sameNameCanonicalLgas = canonicalLgaNameGroups.get(normalize(name)) ?? [];
    const id = sourceFeatureId(feature);
    const uniqueSourceId = Boolean(id) && sourceLgaIdGroups.get(id)?.length === 1;
    const parentStateRows = stateRows.filter(row =>
      normalizeState(row.sourceName) === normalizeState(parent) &&
      row.status === "LEGACY_NAME_MATCH_UNVERIFIED");
    const unique = Boolean(normalize(name) && normalizeState(parent)) && uniqueSourceId &&
      sourceMatches.length === 1 && canonicalMatches.length === 1 && parentStateRows.length === 1;
    if (unique) matchedCanonicalLgaIds.add(canonicalMatches[0].id);
    else findings.push({
      code: sourceMatches.length > 1 ? "AMBIGUOUS_SOURCE_LGA_NAME" :
        canonicalMatches.length > 1 ? "AMBIGUOUS_CANONICAL_LGA_NAME" :
        parentStateRows.length !== 1 ? "UNRESOLVED_PARENT_STATE" :
        sameNameCanonicalLgas.length > 0 ? "CANONICAL_LGA_PARENT_STATE_MISMATCH" :
        !uniqueSourceId ? "SOURCE_LGA_FEATURE_ID_NOT_UNIQUE" : "UNMATCHED_LGA_NAME",
      sourceName: name,
      sourceParentName: parent,
      sourceFeatureId: sourceFeatureId(feature),
      sourceMatches: sourceMatches.length,
      canonicalMatches: canonicalMatches.length,
      matchedParentStates: parentStateRows.length,
    });
    lgaRows.push({
      level: "LGA",
      sourceFeatureId: sourceFeatureId(feature),
      sourceName: name,
      sourceCode: lgaCode(feature),
      sourceParentName: parent,
      sourceParentCode,
      sourceParentFeatureId: sourceParentFeature ? sourceFeatureId(sourceParentFeature) : null,
      canonicalRecordId: unique ? canonicalMatches[0].id : null,
      canonicalCode: unique ? canonicalMatches[0].code ?? null : null,
      canonicalName: unique ? canonicalMatches[0].name : null,
      canonicalParentStateId: unique ? canonicalMatches[0].stateId : null,
      status: unique ? "LEGACY_NAME_MATCH_UNVERIFIED" : "UNRESOLVED",
      matchingRule: "NORMALIZED_PARENT_STATE_AND_LGA_NAME_ONLY",
    });
  }

  const rows = [...stateRows, ...lgaRows];
  const matchedStates = stateRows.filter(row => row.status === "LEGACY_NAME_MATCH_UNVERIFIED").length;
  const matchedLgas = lgaRows.filter(row => row.status === "LEGACY_NAME_MATCH_UNVERIFIED").length;
  const canonicalUnmatchedStates = canonicalStates.filter(row => !matchedCanonicalStateIds.has(row.id));
  const canonicalUnmatchedLgas = canonicalLgas.filter(row => !matchedCanonicalLgaIds.has(row.id));

  return {
    reportType: "NIGERIA_GRID3_LEGACY_COMPARISON_RECOVERY",
    outcome: findings.length ? "REVIEW_REQUIRED" : "CANDIDATES_RECONSTRUCTED_NOT_APPROVED",
    source: {
      dataset: manifest?.dataset ?? null,
      retrievedAt: manifest?.retrievedAt ?? null,
      hashes: actualHashes,
      requiredHistoricalHashes: expectedHashes,
    },
    counts: {
      sourceStates: sourceStates.length,
      sourceLgas: sourceLgas.length,
      canonicalStates: canonicalStates.length,
      canonicalLgas: canonicalLgas.length,
      reconstructedStateCandidates: matchedStates,
      reconstructedLgaCandidates: matchedLgas,
      unresolvedSourceStates: stateRows.length - matchedStates,
      unresolvedSourceLgas: lgaRows.length - matchedLgas,
      unmatchedCanonicalStates: canonicalUnmatchedStates.length,
      unmatchedCanonicalLgas: canonicalUnmatchedLgas.length,
      findings: findings.length,
    },
    rows,
    unmatchedCanonical: {
      states: canonicalUnmatchedStates.map(({ id, name, code }) => ({ id, name, code })),
      lgas: canonicalUnmatchedLgas.map(({ id, name, code, stateId }) => ({ id, name, code, stateId })),
    },
    findings,
    safety: {
      readOnly: true,
      namesUsedAsIdentityKeys: true,
      fuzzyMatchingPerformed: false,
      sourceCodesUsedAsIdentityKeys: false,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      crosswalkGenerated: false,
      mappingsApproved: false,
      note: "These rows reproduce the historical normalized-name comparison only. They are unverified review leads, not source-to-canonical identity mappings, and must not be imported into the explicit crosswalk or attestation workflow.",
    },
  };
}
