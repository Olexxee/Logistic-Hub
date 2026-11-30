import { createHash } from "node:crypto";
import { normalizeAdministrativeLabel } from "./grid3-ocha-inventory-comparison.js";
import { validateNigeriaCrosswalkDecisionRegister } from "./nigeria-crosswalk-adjudication.js";

export const NIGERIA_CROSSWALK_SOURCE_KEYS = Object.freeze({
  GRID3: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
  OCHA: "OCHA_NGA_COD_AB_V01",
});

const EXPECTED = Object.freeze({
  grid3: {
    states: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
    lgas: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
  },
  ocha: {
    states: "a3c7b9fc6b69a9cda02ab0f784b5da93f570181bf9b61ffdbd82780d3b2e2307",
    lgas: "a03a17bbc65d8d1bea09d0884c3a104d6b976f6700290596ed33c95a484d2eb9",
  },
});
const SPATIAL_CONSISTENCY_IOU = 0.9;
const EXPECTED_SPATIAL_AUDIT_SHA256 = "cfd0c7ff4795cc9e4662862d18a277ae6e27a1560ccde3fc2f59faa205f9045b";
const CURRENT_SPATIAL_AUDIT_SHA256 = "e1e779fb8b4f4fccc2abb10ae5dffe6451098db3ceee3d77e6d107a7b62a8ef2";
const CURRENT_OCHA = Object.freeze({ states: "e6fe01536b567cf94ae381860b4a6cc6f955f498f27f4293ecec1fc3b19c6a70", lgas: "f7f7150dca85ac2011d8cf290f16fa3250caf04a99af8dfc9ce20a22dea7aa3c" });
const EXPECTED_CANONICAL_SNAPSHOT_SHA256 = "4251369b02a46a9b4919f530748a78486dc44f678ebf02f45e1d697b0d494dd1";
const stableStringify = value => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const geometrySha256 = geometry => createHash("sha256").update(stableStringify(geometry)).digest("hex");
const get = (properties, field) => {
  const value = properties?.[field];
  return value === undefined || value === null || String(value).trim() === ""
    ? null
    : String(value).trim();
};
const key = (...parts) => parts.map(value => String(value ?? "")).join(":");
const finding = (code, details = {}) => ({ code, ...details });

function requireFeatureCollection(features, expected, label) {
  if (!Array.isArray(features) || features.length !== expected) {
    throw new Error(`${label}: expected ${expected} features; received ${features?.length ?? "invalid"}.`);
  }
  for (const [index, feature] of features.entries()) {
    if (!feature || feature.type !== "Feature" || !feature.geometry || !feature.properties) {
      throw new Error(`${label}: invalid feature at index ${index}.`);
    }
  }
}

function requireUnique(features, field, label) {
  const values = new Set();
  for (const feature of features) {
    const value = get(feature.properties, field);
    if (!value || values.has(value)) throw new Error(`${label}: missing or duplicate ${field} value ${value ?? ""}.`);
    values.add(value);
  }
}

function groupBy(features, selector) {
  const result = new Map();
  for (const feature of features) {
    const value = selector(feature);
    if (!value) continue;
    result.set(value, [...(result.get(value) ?? []), feature]);
  }
  return result;
}

function onlyOne(group, label) {
  if (!group || group.length !== 1) {
    throw new Error(`${label}: expected exactly one feature; received ${group?.length ?? 0}.`);
  }
  return group[0];
}

function sourceIdentity(feature, datasetKey, level, fields, parent = null) {
  const properties = feature.properties;
  const identity = {
    datasetKey,
    featureId: get(properties, fields.id),
    code: get(properties, fields.code),
    name: get(properties, fields.name),
    geometrySha256: feature.geometry ? geometrySha256(feature.geometry) : null,
  };
  if (parent) {
    identity.parentFeatureId = get(parent.properties, parent.fields.id);
    identity.parentCode = get(parent.properties, parent.fields.code);
    identity.parentName = get(parent.properties, parent.fields.name);
  }
  if (!identity.featureId || !identity.code || !identity.name) {
    throw new Error(`${datasetKey} ${level}: incomplete source identity.`);
  }
  if (level === "LGA" && (!identity.parentFeatureId || !identity.parentCode || !identity.parentName)) {
    throw new Error(`${datasetKey} LGA ${identity.featureId}: incomplete parent-State identity.`);
  }
  return identity;
}

function sourceRows(features, datasetKey, level, fields, parentIndex) {
  return features.map(feature => {
    const parent = level === "LGA"
      ? parentIndex.get(get(feature.properties, fields.parentCode))
      : null;
    if (level === "LGA" && !parent) {
      throw new Error(`${datasetKey} parent ${get(feature.properties, fields.parentCode)}: missing State feature.`);
    }
    if (level === "LGA" && fields.parentName &&
        normalizeAdministrativeLabel(get(feature.properties, fields.parentName)) !==
        normalizeAdministrativeLabel(get(parent.properties, fields.parentFields.name))) {
      throw new Error(`${datasetKey} LGA ${get(feature.properties, fields.id)}: embedded parent label does not match its State feature.`);
    }
    return {
      feature,
      identity: sourceIdentity(feature, datasetKey, level, fields, parent
        ? { ...parent, fields: fields.parentFields }
        : null),
    };
  });
}

function canonicalFor(candidate) {
  if (!candidate) return {};
  if (candidate.level === "STATE") {
    return {
      stateId: candidate.candidateCanonicalDatabaseId ?? null,
      stateName: candidate.candidateCanonicalName ?? null,
      stateSourceId: candidate.candidateCanonicalSourceId ?? null,
      stateCode: candidate.candidateCanonicalCode ?? null,
    };
  }
  return {
    stateId: candidate.candidateCanonicalStateDatabaseId ?? null,
    stateName: null,
    stateSourceId: candidate.candidateCanonicalStateSourceId ?? null,
    stateCode: candidate.candidateCanonicalStateCode ?? null,
    parentStateId: candidate.candidateCanonicalStateDatabaseId ?? null,
    lgaId: candidate.candidateCanonicalDatabaseId ?? null,
    lgaName: candidate.candidateCanonicalName ?? null,
    lgaSourceId: candidate.candidateCanonicalSourceId ?? null,
    lgaCode: candidate.candidateCanonicalCode ?? null,
  };
}

function pendingDecision() {
  return { status: "PENDING", reviewerUserId: null, reviewedAt: null, rationale: null };
}

function requireIou(value, reference) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`Spatial audit IoU is missing or invalid for ${reference}.`);
  }
  return value;
}

function makePairedEntry({ level, grid3, ocha, canonicalCandidate, overlap, reference, reciprocalSpatialCandidate = null }) {
  const hasSpatialMetric = typeof overlap === "number" && Number.isFinite(overlap);
  if (level === "LGA") overlap = requireIou(overlap, reference);
  const possibleLabelInversion = reciprocalSpatialCandidate?.possibleLabelInversion === true;
  const spatiallyConsistent = hasSpatialMetric && overlap >= SPATIAL_CONSISTENCY_IOU && !possibleLabelInversion;
  const spatialAssessment = !hasSpatialMetric
    ? {
        status: "NOT_ASSESSED",
        overlapRatio: null,
        metric: null,
        findingReference: reference,
        rationale: "The current pinned overlay audit does not provide a State polygon IoU. State identity remains a pending name-based candidate and requires separate human evidence and spatial assessment.",
      }
    : possibleLabelInversion
    ? {
        status: "POSSIBLE_LABEL_INVERSION",
        overlapRatio: overlap,
        metric: "INTERSECTION_OVER_UNION",
        findingReference: reference,
        rationale: "A crosswise reciprocal different-name spatial candidate exists. This is a possible label inversion requiring human investigation, not an asserted counterpart.",
      }
    : spatiallyConsistent
    ? {
        status: "CONSISTENT",
        overlapRatio: overlap,
        metric: "INTERSECTION_OVER_UNION",
        findingReference: reference,
        rationale: "GRID3/OCHA polygon IoU is " + overlap.toFixed(6) + ". This is a screening signal, not proof of legal or geographic identity.",
      }
    : {
        status: "MATERIAL_DIVERGENCE",
        overlapRatio: overlap,
        metric: "INTERSECTION_OVER_UNION",
        findingReference: reference,
        rationale: "Same normalized name and parent, but polygon IoU " + overlap.toFixed(6) + " is below the " + SPATIAL_CONSISTENCY_IOU.toFixed(2) + " screening threshold. Human adjudication required.",
      };
  return {
    schemaVersion: 1,
    level,
    classification: spatiallyConsistent || !hasSpatialMetric ? "EXACT_NAME_AND_HIERARCHY" : "SPATIAL_CONFLICT",
    source: grid3.identity,
    corroboratingSource: ocha.identity,
    canonical: canonicalFor(canonicalCandidate),
    nameVariants: [],
    spatialAssessment,
    evidence: [],
    decision: pendingDecision(),
    researchNotes: {
      pairingBasis: level === "STATE" ? "NORMALIZED_STATE_NAME" : "NORMALIZED_PARENT_STATE_AND_LGA_NAME",
      spatialScreeningThresholdIou: hasSpatialMetric ? SPATIAL_CONSISTENCY_IOU : null,
      reciprocalSpatialCandidate,
      noIdentityClaim: true,
    },
  };
}

function makeUnmatchedEntry({ level, row, canonicalCandidate, researchNote }) {
  return {
    schemaVersion: 1,
    level,
    classification: "UNRESOLVED_IDENTITY",
    source: row.identity,
    canonical: canonicalFor(canonicalCandidate),
    nameVariants: [],
    spatialAssessment: {
      status: "NOT_COMPARABLE",
      rationale: "No unique counterpart was established by exact normalized parent-scoped name matching. Spatial nearest-neighbour candidates are retained only as research leads.",
    },
    evidence: [],
    decision: pendingDecision(),
    researchNotes: {
      pairingBasis: "NO_UNIQUE_EXACT_NORMALIZED_COUNTERPART",
      spatialCandidate: researchNote ?? null,
      noCounterpartAsserted: true,
    },
  };
}

function assertSourceProvenance(spatialAudit, candidateDraft, spatialAuditSha256) {
  const legacyAudit = spatialAuditSha256 === EXPECTED_SPATIAL_AUDIT_SHA256 &&
    spatialAudit?.reportType === "GRID3_OCHA_NIGERIA_SPATIAL_RECONCILIATION_AUDIT";
  const currentAudit = spatialAuditSha256 === CURRENT_SPATIAL_AUDIT_SHA256 &&
    spatialAudit?.reportType === "NIGERIA_GRID3_OCHA_LGA_POLYGON_OVERLAY_AUDIT";
  if (!legacyAudit && !currentAudit) {
    throw new Error("Spatial audit artifact SHA-256 or report type does not match an approved pinned audit snapshot.");
  }
  if (legacyAudit) {
    const sources = spatialAudit.sources ?? {};
    for (const level of ["states", "lgas"]) {
      const grid3Key = level === "states" ? "stateManifestSha256" : "lgaManifestSha256";
      const ochaKey = level === "states" ? "stateRawSha256" : "lgaRawSha256";
      if (sources.grid3?.[grid3Key] !== EXPECTED.grid3[level]) throw new Error("GRID3 " + level + " spatial-audit source hash mismatch.");
      if (sources.ocha?.[ochaKey] !== EXPECTED.ocha[level]) throw new Error("OCHA " + level + " spatial-audit source hash mismatch.");
    }
    if (spatialAudit?.internalIntegrity?.allFourLayersHaveValidNonEmptyGeometry !== true ||
        spatialAudit?.stateComparison?.matchedPairs !== 37 ||
        spatialAudit?.lgaComparison?.exactNormalizedNamePairs !== 741 ||
        spatialAudit?.lgaComparison?.unmatchedNamesEachSource !== 33 ||
        spatialAudit?.lgaComparison?.exactNamePairRows?.length !== 741 ||
        spatialAudit?.lgaComparison?.highestOverlapCandidateRows?.length !== 774 ||
        spatialAudit?.lgaComparison?.reciprocalDifferentNamePairs?.length !== 37) {
      throw new Error("Legacy spatial audit integrity flags or comparison inventory counts are invalid.");
    }
  } else {
    if (spatialAudit?.provenance?.grid3?.manifestSha256 !== "d000a14136dc67e2267b4038cd6190811cc0a1d13d432d8c10fc3756e93768f8" ||
        spatialAudit?.provenance?.grid3?.dataSha256 !== EXPECTED.grid3.lgas ||
        spatialAudit?.provenance?.ocha?.manifestSha256 !== "17cbc03d80e4c5eb08b033cc697f60d13fded97176b9dd7a28b3893a98581cf4" ||
        spatialAudit?.provenance?.ocha?.dataSha256 !== CURRENT_OCHA.lgas ||
        spatialAudit?.sourceInventory?.grid3?.featureCount !== 774 ||
        spatialAudit?.sourceInventory?.ocha?.featureCount !== 774 ||
        spatialAudit?.counts?.exactNormalizedParentAndNamePairs !== 703 ||
        spatialAudit?.counts?.reciprocalDifferentNamePairs !== 73 ||
        spatialAudit?.exactNamePairRows?.length !== 703 ||
        spatialAudit?.highestOverlapCandidateRows?.length !== 774 ||
        spatialAudit?.highestOverlapCandidateRowsOcha?.length !== 774 ||
        spatialAudit?.reciprocalDifferentNamePairs?.length !== 73 ||
        spatialAudit?.positiveAreaCandidateRows?.length !== 3746 ||
        spatialAudit?.safety?.mappingApprovalsPerformed !== false ||
        spatialAudit?.safety?.productionDatabaseTouched !== false) {
      throw new Error("Current GRID3/OCHA LGA overlay audit provenance, safety flags or inventory counts are invalid.");
    }
  }
  if (candidateDraft?.reportType !== "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT" ||
      candidateDraft.source?.sourceKey !== NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3 ||
      candidateDraft.source?.hashes?.states !== EXPECTED.grid3.states ||
      candidateDraft.source?.hashes?.lgas !== EXPECTED.grid3.lgas ||
      candidateDraft.counts?.stateCandidates !== 37 ||
      candidateDraft.counts?.lgaCandidates !== 774 ||
      candidateDraft.canonicalDatabaseSnapshot?.sha256 !== EXPECTED_CANONICAL_SNAPSHOT_SHA256 ||
      candidateDraft.canonicalDatabaseSnapshot?.counts?.states !== 37 ||
      candidateDraft.canonicalDatabaseSnapshot?.counts?.lgas !== 774 ||
      candidateDraft.candidates?.length !== 811 ||
      candidateDraft.candidates.filter(item => item.level === "STATE").length !== 37 ||
      candidateDraft.candidates.filter(item => item.level === "LGA").length !== 774) {
    throw new Error("GRID3 candidate draft is missing, incomplete, or pinned to different source snapshots.");
  }
}

export function buildNigeriaCrosswalkAdjudicationRegister({
  grid3States, grid3Lgas, ochaStates, ochaLgas, candidateDraft, spatialAudit, spatialAuditSha256,
}) {
  assertSourceProvenance(spatialAudit, candidateDraft, spatialAuditSha256);
  requireFeatureCollection(grid3States, 37, "GRID3 States");
  requireFeatureCollection(grid3Lgas, 774, "GRID3 LGAs");
  requireFeatureCollection(ochaStates, 37, "OCHA States");
  requireFeatureCollection(ochaLgas, 774, "OCHA LGAs");

  for (const [features, field, label] of [
    [grid3States, "uniq_id", "GRID3 State IDs"],
    [grid3Lgas, "uniq_id", "GRID3 LGA IDs"],
    [ochaStates, "fid", "OCHA State IDs"],
    [ochaLgas, "fid", "OCHA LGA IDs"],
  ]) requireUnique(features, field, label);
  for (const [features, field, label] of [
    [grid3States, "statecode", "GRID3 State codes"],
    [grid3Lgas, "lgacode", "GRID3 LGA codes"],
    [ochaStates, "adm1_pcode", "OCHA State P-codes"],
    [ochaLgas, "adm2_pcode", "OCHA LGA P-codes"],
  ]) requireUnique(features, field, label);

  const grid3StateByCode = new Map(grid3States.map(feature => [get(feature.properties, "statecode"), feature]));
  const ochaStateByCode = new Map(ochaStates.map(feature => [get(feature.properties, "adm1_pcode"), feature]));
  const grid3StateRows = sourceRows(grid3States, NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3, "STATE",
    { id: "uniq_id", code: "statecode", name: "statename" });
  const ochaStateRows = sourceRows(ochaStates, NIGERIA_CROSSWALK_SOURCE_KEYS.OCHA, "STATE",
    { id: "fid", code: "adm1_pcode", name: "adm1_en" });
  const grid3LgaRows = sourceRows(grid3Lgas, NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3, "LGA", {
    id: "uniq_id", code: "lgacode", name: "lganame", parentCode: "statecode", parentName: "statename",
    parentFields: { id: "uniq_id", code: "statecode", name: "statename" },
  }, grid3StateByCode);
  const ochaLgaRows = sourceRows(ochaLgas, NIGERIA_CROSSWALK_SOURCE_KEYS.OCHA, "LGA", {
    id: "fid", code: "adm2_pcode", name: "adm2_en", parentCode: "adm1_pcode", parentName: "adm1_en",
    parentFields: { id: "fid", code: "adm1_pcode", name: "adm1_en" },
  }, ochaStateByCode);

  const candidateByGrid3Feature = new Map();
  for (const candidate of candidateDraft.candidates) {
    const candidateKey = `${candidate.level}:${candidate.sourceFeatureId}`;
    if (!candidate.sourceFeatureId || candidateByGrid3Feature.has(candidateKey)) {
      throw new Error(`GRID3 candidate draft contains a missing or duplicate source key: ${candidateKey}.`);
    }
    candidateByGrid3Feature.set(candidateKey, candidate);
  }
  if (candidateByGrid3Feature.size !== 811) {
    throw new Error("GRID3 candidate draft does not contain 811 unique source decisions.");
  }
  for (const row of [...grid3StateRows, ...grid3LgaRows]) {
    const candidate = candidateByGrid3Feature.get(`${row.identity.datasetKey === NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3 ? (row.identity.parentFeatureId ? "LGA" : "STATE") : ""}:${row.identity.featureId}`);
    if (!candidate) throw new Error(`GRID3 feature ${row.identity.featureId} has no canonical candidate draft row.`);
  }

  const lgaAudit = spatialAudit.lgaComparison ?? spatialAudit;
  const stateSpatial = new Map((spatialAudit.stateComparison?.rows ?? []).map(row =>
    [normalizeAdministrativeLabel(row.state), row]));
  const exactLgaSpatial = new Map((lgaAudit.exactNamePairRows ?? []).map(row =>
    [key(normalizeAdministrativeLabel(row.grid3_state ?? row.state), normalizeAdministrativeLabel(row.grid3_lga ?? row.name)), row]));
  const highestOverlapRows = lgaAudit.highestOverlapCandidateRows ?? [];
  const highestOverlapRowsOcha = lgaAudit.highestOverlapCandidateRowsOcha ?? highestOverlapRows;
  const highestOverlapByGrid3Code = new Map(highestOverlapRows.map(row =>
    [String(row.grid3_lgacode), row]));
  const highestOverlapByOchaCode = new Map(highestOverlapRowsOcha.map(row =>
    [String(row.ocha_pcode), row]));
  const reciprocalRows = lgaAudit.reciprocalDifferentNamePairs ?? [];
  const reciprocalByGrid3Code = new Map();
  const reciprocalByOchaCode = new Map();
  const reciprocalByStateAndGrid3Name = new Map(reciprocalRows.map(row =>
    [key(normalizeAdministrativeLabel(row.grid3_state ?? row.state), normalizeAdministrativeLabel(row.grid3_lga)), row]));
  for (const row of reciprocalRows) {
    const reverse = reciprocalByStateAndGrid3Name.get(
      key(normalizeAdministrativeLabel(row.grid3_state ?? row.state), normalizeAdministrativeLabel(row.ocha_lga)),
    );
    const possibleLabelInversion = Boolean(reverse &&
      normalizeAdministrativeLabel(reverse.ocha_lga) === normalizeAdministrativeLabel(row.grid3_lga) &&
      String(reverse.grid3_lgacode) !== String(row.grid3_lgacode));
    const diagnostic = {
      state: row.grid3_state ?? row.state,
      grid3Name: row.grid3_lga,
      grid3Code: String(row.grid3_lgacode),
      ochaName: row.ocha_lga,
      ochaPCode: row.ocha_pcode,
      iou: row.iou,
      possibleLabelInversion,
      interpretation: possibleLabelInversion
        ? "Crosswise reciprocal name/geometry lead; possible label inversion only, not an asserted identity."
        : "Reciprocal spatial lead only; not an asserted identity.",
    };
    reciprocalByGrid3Code.set(String(row.grid3_lgacode), diagnostic);
    reciprocalByOchaCode.set(String(row.ocha_pcode), diagnostic);
  }

  const grid3StateGroups = groupBy(grid3StateRows, row => normalizeAdministrativeLabel(row.identity.name));
  const ochaStateGroups = groupBy(ochaStateRows, row => normalizeAdministrativeLabel(row.identity.name));
  const grid3LgaGroups = groupBy(grid3LgaRows, row =>
    key(normalizeAdministrativeLabel(row.identity.parentName), normalizeAdministrativeLabel(row.identity.name)));
  const ochaLgaGroups = groupBy(ochaLgaRows, row =>
    key(normalizeAdministrativeLabel(row.identity.parentName), normalizeAdministrativeLabel(row.identity.name)));

  const entries = [];
  const consumedGrid3States = new Set();
  const consumedOchaStates = new Set();
  for (const [normalizedName, left] of grid3StateGroups) {
    const right = ochaStateGroups.get(normalizedName);
    if (left.length === 1 && right?.length === 1) {
      const grid3 = left[0], ocha = right[0];
      const spatial = stateSpatial.get(normalizedName) ?? null;
      const candidate = candidateByGrid3Feature.get(`STATE:${grid3.identity.featureId}`);
      entries.push(makePairedEntry({
        level: "STATE", grid3, ocha, canonicalCandidate: candidate,
        overlap: spatial?.iou ?? null, reference: `state:${normalizedName}`,
      }));
      consumedGrid3States.add(grid3.identity.featureId);
      consumedOchaStates.add(ocha.identity.featureId);
    }
  }
  for (const row of [...grid3StateRows.filter(item => !consumedGrid3States.has(item.identity.featureId)),
    ...ochaStateRows.filter(item => !consumedOchaStates.has(item.identity.featureId))]) {
    entries.push(makeUnmatchedEntry({
      level: "STATE",
      row,
      canonicalCandidate: row.identity.datasetKey === NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3
        ? candidateByGrid3Feature.get(`STATE:${row.identity.featureId}`) : null,
    }));
  }

  const consumedGrid3Lgas = new Set();
  const consumedOchaLgas = new Set();
  for (const [normalizedParentAndName, left] of grid3LgaGroups) {
    const right = ochaLgaGroups.get(normalizedParentAndName);
    if (left.length === 1 && right?.length === 1) {
      const grid3 = left[0], ocha = right[0];
      const spatialKey = key(normalizeAdministrativeLabel(grid3.identity.parentName), normalizeAdministrativeLabel(grid3.identity.name));
      const spatial = exactLgaSpatial.get(spatialKey);
      if (!spatial) throw new Error(`Missing LGA spatial comparison for ${grid3.identity.parentName}/${grid3.identity.name}.`);
      const candidate = candidateByGrid3Feature.get(`LGA:${grid3.identity.featureId}`);
      entries.push(makePairedEntry({
        level: "LGA", grid3, ocha, canonicalCandidate: candidate,
        overlap: spatial.iou, reference: `lga:${spatialKey}`,
        reciprocalSpatialCandidate: reciprocalByGrid3Code.get(grid3.identity.code) ?? null,
      }));
      consumedGrid3Lgas.add(grid3.identity.featureId);
      consumedOchaLgas.add(ocha.identity.featureId);
    }
  }

  const unmatchedGrid3Lgas = grid3LgaRows.filter(row => !consumedGrid3Lgas.has(row.identity.featureId));
  const unmatchedOchaLgas = ochaLgaRows.filter(row => !consumedOchaLgas.has(row.identity.featureId));
  for (const row of unmatchedGrid3Lgas) {
    const diagnostic = highestOverlapByGrid3Code.get(row.identity.code);
    entries.push(makeUnmatchedEntry({
      level: "LGA",
      row,
      canonicalCandidate: candidateByGrid3Feature.get(`LGA:${row.identity.featureId}`),
      researchNote: {
        highestOverlap: diagnostic ? {
          counterpartName: diagnostic.ocha_lga,
          counterpartCode: diagnostic.ocha_pcode,
          iou: diagnostic.iou,
          sameNormalizedName: diagnostic.same_normalized_name,
          interpretation: "Highest-overlap feature is a research lead only; it is not asserted as this feature's counterpart.",
        } : null,
        reciprocalSpatialCandidate: reciprocalByGrid3Code.get(row.identity.code) ?? null,
      },
    }));
  }
  for (const row of unmatchedOchaLgas) {
    const diagnostic = highestOverlapByOchaCode.get(row.identity.code);
    entries.push(makeUnmatchedEntry({
      level: "LGA",
      row,
      researchNote: {
        highestOverlap: diagnostic ? {
          possibleGrid3Name: diagnostic.grid3_lga,
          possibleGrid3Code: diagnostic.grid3_lgacode,
          iou: diagnostic.iou,
          sameNormalizedName: diagnostic.same_normalized_name,
          interpretation: "Highest-overlap feature is a research lead only; it is not asserted as this feature's counterpart.",
        } : null,
        reciprocalSpatialCandidate: reciprocalByOchaCode.get(row.identity.code) ?? null,
      },
    }));
  }

  const register = {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sourceSnapshots: {
      grid3: { datasetKey: NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3, hashes: EXPECTED.grid3 },
      ocha: { datasetKey: NIGERIA_CROSSWALK_SOURCE_KEYS.OCHA, hashes: EXPECTED.ocha },
      canonicalCandidateDraft: candidateDraft.canonicalDatabaseSnapshot ?? null,
      spatialAuditGeneratedAt: spatialAudit.generatedAt ?? null,
      spatialAuditSha256,
    },
    spatialScreening: {
      metric: "INTERSECTION_OVER_UNION",
      consistentAtOrAboveIou: SPATIAL_CONSISTENCY_IOU,
      note: "The threshold is a conservative research triage rule, not an identity or legal-boundary criterion.",
    },
    outcome: "PENDING_HUMAN_ADJUDICATION",
    counts: {
      states: entries.filter(entry => entry.level === "STATE").length,
      lgas: entries.filter(entry => entry.level === "LGA").length,
      pairedStates: entries.filter(entry => entry.level === "STATE" && entry.corroboratingSource).length,
      pairedLgas: entries.filter(entry => entry.level === "LGA" && entry.corroboratingSource).length,
      oneSidedUnresolved: entries.filter(entry => !entry.corroboratingSource).length,
      spatialConflicts: entries.filter(entry => entry.classification === "SPATIAL_CONFLICT").length,
      pending: entries.length,
    },
    entries,
    safety: {
      databaseReadOnly: true,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      mappingsPersisted: false,
      mappingsApproved: false,
      identityVerified: false,
      approvalGranted: false,
    },
    limitations: [
      "Normalized names and parent-State labels are used only to create research pairs; they do not establish identity.",
      "Polygon IoU is a screening signal only. Neither source is presumed authoritative and neither dataset is a legal boundary certification.",
      "One-sided unmatched features remain unresolved even when a highest-overlap diagnostic is present.",
      "The 0.90 IoU threshold is a triage threshold, not a legal, scientific, or universal identity threshold.",
      "No evidence has been supplied by this materializer and no decision is approved.",
    ],
  };
  const validation = validateNigeriaCrosswalkDecisionRegister(register, {
    [NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3]: 811,
    [NIGERIA_CROSSWALK_SOURCE_KEYS.OCHA]: 811,
  });
  if (validation.findings.length) {
    throw new Error(`Generated adjudication register failed validation: ${JSON.stringify(validation.findings.slice(0, 10))}`);
  }
  register.validation = validation;
  return register;
}
