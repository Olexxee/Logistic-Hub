const SOURCE_KEY = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const REQUIRED_LEVELS = ["STATE", "LGA"];

const text = value => value === undefined || value === null ? null : String(value).trim() || null;
const featureId = feature => text(feature?.properties?.uniq_id ?? feature?.properties?.FID ?? feature?.properties?.OBJECTID);
const sourceCode = (feature, level) => text(feature?.properties?.[level === "STATE" ? "statecode" : "lgacode"] ?? feature?.properties?.[level === "STATE" ? "state_code" : "lga_code"]);
const parentSourceCode = feature => text(feature?.properties?.statecode ?? feature?.properties?.state_code);

function finding(code, details = {}) {
  return { code, ...details };
}

/**
 * Build a read-only, explicit-key reconciliation report.
 *
 * The crosswalk is the only authority for source-to-canonical identity.
 * Names are output for human review only and are never used to join records.
 */
export function buildNigeriaBoundaryCrosswalkReport({
  states,
  lgas,
  manifest,
  canonicalGeography,
  canonicalSource,
  crosswalk,
  expected = { states: 37, lgas: 774 },
}) {
  const findings = [];
  const stateFeatures = states?.features ?? [];
  const lgaFeatures = lgas?.features ?? [];
  const datasetVersion = manifest?.files?.states?.sha256 && manifest?.files?.lgas?.sha256
    ? `${manifest.files.states.sha256}-${manifest.files.lgas.sha256}`
    : null;

  if (states?.type !== "FeatureCollection" || !Array.isArray(states.features)) findings.push(finding("STATE_GEOJSON_INVALID"));
  if (lgas?.type !== "FeatureCollection" || !Array.isArray(lgas.features)) findings.push(finding("LGA_GEOJSON_INVALID"));
  if (!datasetVersion) findings.push(finding("GRID3_MANIFEST_HASHES_REQUIRED"));
  if (stateFeatures.length !== expected.states) findings.push(finding("STATE_FEATURE_COUNT_MISMATCH", { expected: expected.states, actual: stateFeatures.length }));
  if (lgaFeatures.length !== expected.lgas) findings.push(finding("LGA_FEATURE_COUNT_MISMATCH", { expected: expected.lgas, actual: lgaFeatures.length }));
  if (!canonicalSource?.version || !canonicalSource?.name) findings.push(finding("CANONICAL_SOURCE_PROVENANCE_REQUIRED"));
  if (!Array.isArray(canonicalGeography)) findings.push(finding("CANONICAL_GEOGRAPHY_INVALID"));
  if (!crosswalk || crosswalk.schemaVersion !== 1 || !Array.isArray(crosswalk.mappings)) findings.push(finding("CROSSWALK_SCHEMA_INVALID"));
  if (crosswalk?.source?.sourceKey !== SOURCE_KEY) findings.push(finding("CROSSWALK_SOURCE_KEY_MISMATCH"));
  if (crosswalk?.source?.sourceVersion !== datasetVersion) findings.push(finding("CROSSWALK_DATASET_VERSION_MISMATCH", { expected: datasetVersion, actual: crosswalk?.source?.sourceVersion ?? null }));
  if (crosswalk?.canonical?.version !== canonicalSource?.version) findings.push(finding("CROSSWALK_CANONICAL_VERSION_MISMATCH", { expected: canonicalSource?.version ?? null, actual: crosswalk?.canonical?.version ?? null }));

  const canonicalStates = new Map((canonicalGeography ?? []).map(state => [state.sourceId, state]));
  const canonicalLgas = new Map((canonicalGeography ?? []).flatMap(state => (state.lgas ?? []).map(lga => [lga.sourceId, { ...lga, parentSourceId: state.sourceId, parentCode: state.code }])));
  const sourceRows = [
    ...stateFeatures.map(feature => ({ level: "STATE", feature, id: featureId(feature), code: sourceCode(feature, "STATE"), parentCode: null })),
    ...lgaFeatures.map(feature => ({ level: "LGA", feature, id: featureId(feature), code: sourceCode(feature, "LGA"), parentCode: parentSourceCode(feature) })),
  ];
  const sourceKeys = new Set();
  for (const row of sourceRows) {
    if (!row.id) findings.push(finding("SOURCE_FEATURE_ID_MISSING", { level: row.level, sourceName: text(row.feature?.properties?.statename ?? row.feature?.properties?.lganame) }));
    const key = `${row.level}:${row.id}`;
    if (sourceKeys.has(key)) findings.push(finding("SOURCE_FEATURE_ID_DUPLICATE", { level: row.level, sourceFeatureId: row.id }));
    sourceKeys.add(key);
  }

  const mappings = crosswalk?.mappings ?? [];
  const mappingByFeature = new Map();
  const canonicalTargets = new Map();
  for (const mapping of mappings) {
    const key = `${mapping.level}:${text(mapping.sourceFeatureId)}`;
    if (!REQUIRED_LEVELS.includes(mapping.level) || !mapping.sourceFeatureId || !mapping.canonicalSourceId) {
      findings.push(finding("MAPPING_IDENTITY_FIELDS_INVALID", { mappingId: mapping.id ?? null, level: mapping.level ?? null }));
      continue;
    }
    if (mappingByFeature.has(key)) findings.push(finding("DUPLICATE_SOURCE_MAPPING", { level: mapping.level, sourceFeatureId: mapping.sourceFeatureId }));
    mappingByFeature.set(key, mapping);
    const targetKey = `${mapping.level}:${mapping.canonicalSourceId}`;
    if (canonicalTargets.has(targetKey)) findings.push(finding("DUPLICATE_CANONICAL_TARGET", { level: mapping.level, canonicalSourceId: mapping.canonicalSourceId }));
    canonicalTargets.set(targetKey, key);
    const evidence = mapping.evidence;
    if (!evidence?.sourceUrl || !evidence?.reference || !evidence?.retrievedAt || !evidence?.method) {
      findings.push(finding("MAPPING_EVIDENCE_INCOMPLETE", { level: mapping.level, sourceFeatureId: mapping.sourceFeatureId }));
    }
  }

  const sourceStateByCode = new Map();
  for (const row of sourceRows.filter(item => item.level === "STATE")) {
    if (!row.code) continue;
    const matches = sourceStateByCode.get(row.code) ?? [];
    matches.push(row);
    sourceStateByCode.set(row.code, matches);
  }

  const reportRows = sourceRows.map(row => {
    const mapping = mappingByFeature.get(`${row.level}:${row.id}`);
    const sourceName = text(row.feature?.properties?.[row.level === "STATE" ? "statename" : "lganame"]);
    const base = {
      level: row.level,
      sourceFeatureId: row.id,
      sourceCode: row.code,
      sourceName,
      parentSourceCode: row.parentCode,
      status: mapping ? "MAPPED_EXPLICITLY" : "UNMAPPED",
      canonicalSourceId: mapping?.canonicalSourceId ?? null,
      canonicalCode: mapping?.canonicalCode ?? null,
      canonicalName: null,
      evidence: mapping?.evidence ?? null,
    };
    if (!mapping) return base;
    if (mapping.sourceCode !== row.code) findings.push(finding("MAPPING_SOURCE_CODE_MISMATCH", { level: row.level, sourceFeatureId: row.id, expected: row.code, actual: mapping.sourceCode ?? null }));
    if (row.level === "STATE") {
      const canonical = canonicalStates.get(mapping.canonicalSourceId);
      if (!canonical || canonical.code !== mapping.canonicalCode) findings.push(finding("CANONICAL_STATE_REFERENCE_INVALID", { sourceFeatureId: row.id, canonicalSourceId: mapping.canonicalSourceId }));
      return { ...base, canonicalName: canonical?.name ?? null };
    }
    const parents = sourceStateByCode.get(row.parentCode) ?? [];
    if (parents.length !== 1) findings.push(finding("SOURCE_PARENT_STATE_AMBIGUOUS", { sourceFeatureId: row.id, parentSourceCode: row.parentCode, matches: parents.length }));
    const canonical = canonicalLgas.get(mapping.canonicalSourceId);
    if (!canonical || canonical.code !== mapping.canonicalCode) findings.push(finding("CANONICAL_LGA_REFERENCE_INVALID", { sourceFeatureId: row.id, canonicalSourceId: mapping.canonicalSourceId }));
    const parentMapping = parents.length === 1 ? mappingByFeature.get(`STATE:${parents[0].id}`) : null;
    if (!parentMapping) findings.push(finding("PARENT_STATE_MAPPING_REQUIRED", { sourceFeatureId: row.id, parentFeatureId: parents[0]?.id ?? null }));
    else if (canonical && canonical.parentSourceId !== parentMapping.canonicalSourceId) findings.push(finding("CANONICAL_PARENT_STATE_MISMATCH", { sourceFeatureId: row.id, expectedCanonicalStateId: parentMapping.canonicalSourceId, actualCanonicalStateId: canonical.parentSourceId }));
    return { ...base, canonicalName: canonical?.name ?? null };
  });

  for (const mapping of mappings) {
    if (!sourceKeys.has(`${mapping.level}:${mapping.sourceFeatureId}`)) findings.push(finding("MAPPING_SOURCE_FEATURE_NOT_FOUND", { level: mapping.level, sourceFeatureId: mapping.sourceFeatureId }));
  }

  const mappedStates = reportRows.filter(row => row.level === "STATE" && row.status === "MAPPED_EXPLICITLY").length;
  const mappedLgas = reportRows.filter(row => row.level === "LGA" && row.status === "MAPPED_EXPLICITLY").length;
  const unresolvedStates = reportRows.filter(row => row.level === "STATE" && row.status !== "MAPPED_EXPLICITLY").length;
  const unresolvedLgas = reportRows.filter(row => row.level === "LGA" && row.status !== "MAPPED_EXPLICITLY").length;
  const outcome = findings.length === 0 && unresolvedStates === 0 && unresolvedLgas === 0 &&
    mappedStates === expected.states && mappedLgas === expected.lgas ? "READY_FOR_HUMAN_REVIEW" : "REVIEW_REQUIRED";

  return {
    reportType: "NIGERIA_GRID3_CANONICAL_CROSSWALK_RECONCILIATION",
    generatedAt: new Date().toISOString(),
    outcome,
    source: { sourceKey: SOURCE_KEY, sourceVersion: datasetVersion, dataset: manifest?.dataset ?? null },
    canonical: { name: canonicalSource?.name ?? null, version: canonicalSource?.version ?? null },
    counts: { sourceStates: stateFeatures.length, sourceLgas: lgaFeatures.length, mappedStates, mappedLgas, unresolvedStates, unresolvedLgas, findings: findings.length },
    findings,
    rows: reportRows,
    safety: {
      readOnly: true,
      namesUsedAsIdentityKeys: false,
      fuzzyMatchingPerformed: false,
      codeEquivalenceAssumed: false,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      mappingsApproved: false,
      note: "An explicit crosswalk with evidence only produces a review candidate. This report never approves or persists mappings.",
    },
  };
}
