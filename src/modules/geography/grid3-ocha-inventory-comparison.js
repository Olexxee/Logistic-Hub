const normalizeBase = value => String(value ?? "").normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/&/g, "and")
  .replace(/[^a-z0-9]+/g, " ")
  .trim()
  .replace(/\s+/g, " ");

export function normalizeAdministrativeLabel(value) {
  const normalized = normalizeBase(value);
  if (["fct", "abuja", "federal capital territory"].includes(normalized)) {
    return "federal capital territory";
  }
  return normalized;
}

const get = (properties, field) => {
  const value = properties?.[field];
  return value === undefined || value === null || String(value).trim() === ""
    ? null
    : String(value).trim();
};

function requireNonEmpty(features, fields, label) {
  for (const [index, feature] of features.entries()) {
    for (const field of fields) {
      if (!get(feature.properties, field)) {
        throw new Error(`${label}: feature at index ${index} is missing ${field}.`);
      }
    }
  }
}

function requireUnique(features, field, label) {
  const values = new Set();
  for (const feature of features) {
    const value = get(feature.properties, field);
    if (!value) throw new Error(`${label}: missing ${field}.`);
    if (values.has(value)) throw new Error(`${label}: duplicate ${field} ${value}.`);
    values.add(value);
  }
  return values;
}

function groupBy(features, keyFor) {
  const groups = new Map();
  for (const feature of features) {
    const key = keyFor(feature);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), feature]);
  }
  return groups;
}

function sourceRow(feature, fields, objectIdField) {
  const properties = feature.properties ?? {};
  return {
    sourceFeatureId: get(properties, objectIdField),
    sourceCode: get(properties, fields.code),
    sourceName: get(properties, fields.name),
    sourceParentCode: fields.parentCode ? get(properties, fields.parentCode) : null,
    sourceParentName: fields.parentName ? get(properties, fields.parentName) : null,
  };
}

/**
 * Compare administrative inventories by normalized names and parent labels only.
 * This deliberately does not inspect polygon coordinates or establish identity.
 */
export function compareGrid3OchaInventories({
  grid3States,
  grid3Lgas,
  ochaStates,
  ochaLgas,
  grid3StateObjectIdField = "FID",
  grid3LgaObjectIdField = "FID",
  ochaStateObjectIdField = "OBJECTID",
  ochaLgaObjectIdField = "OBJECTID",
}) {
  for (const [label, features] of [
    ["GRID3 States", grid3States], ["GRID3 LGAs", grid3Lgas],
    ["OCHA States", ochaStates], ["OCHA LGAs", ochaLgas],
  ]) {
    if (!Array.isArray(features)) throw new Error(`${label}: expected a feature array.`);
  }

  requireNonEmpty(grid3States, ["statename", "statecode"], "GRID3 States");
  requireNonEmpty(grid3Lgas, ["lganame", "lgacode", "statecode", "statename"], "GRID3 LGAs");
  requireNonEmpty(ochaStates, ["adm1_en", "adm1_pcode"], "OCHA States");
  requireNonEmpty(ochaLgas, ["adm2_en", "adm2_pcode", "adm1_pcode", "adm1_en"], "OCHA LGAs");
  requireUnique(grid3States, "statecode", "GRID3 States");
  requireUnique(grid3States, grid3StateObjectIdField === "FID" ? "uniq_id" : grid3StateObjectIdField, "GRID3 States");
  requireUnique(grid3Lgas, "lgacode", "GRID3 LGAs");
  requireUnique(grid3Lgas, grid3LgaObjectIdField === "FID" ? "uniq_id" : grid3LgaObjectIdField, "GRID3 LGAs");
  requireUnique(ochaStates, "adm1_pcode", "OCHA States");
  requireUnique(ochaStates, ochaStateObjectIdField, "OCHA States");
  requireUnique(ochaLgas, "adm2_pcode", "OCHA LGAs");
  requireUnique(ochaLgas, ochaLgaObjectIdField, "OCHA LGAs");

  const grid3StateByCode = new Map(grid3States.map(feature => [
    get(feature.properties, "statecode"),
    get(feature.properties, "statename"),
  ]));
  const ochaStateByCode = new Map(ochaStates.map(feature => [
    get(feature.properties, "adm1_pcode"),
    get(feature.properties, "adm1_en"),
  ]));

  const grid3StateGroups = groupBy(grid3States, feature =>
    normalizeAdministrativeLabel(get(feature.properties, "statename")));
  const ochaStateGroups = groupBy(ochaStates, feature =>
    normalizeAdministrativeLabel(get(feature.properties, "adm1_en")));
  const statePairs = [];
  const unmatchedGrid3States = [];
  const unmatchedOchaStates = [];
  const ambiguousStates = [];
  const stateKeys = new Set([...grid3StateGroups.keys(), ...ochaStateGroups.keys()]);

  for (const key of [...stateKeys].sort()) {
    const left = grid3StateGroups.get(key) ?? [];
    const right = ochaStateGroups.get(key) ?? [];
    if (left.length === 1 && right.length === 1) {
      statePairs.push({
        matchBasis: "NORMALIZED_STATE_NAME_ONLY",
        grid3: sourceRow(left[0], { code: "statecode", name: "statename" }, grid3StateObjectIdField === "FID" ? "uniq_id" : grid3StateObjectIdField),
        ocha: sourceRow(right[0], { code: "adm1_pcode", name: "adm1_en" }, ochaStateObjectIdField),
        geometryCompared: false,
        identityVerified: false,
      });
    } else if (left.length > 1 || right.length > 1) {
      ambiguousStates.push({ normalizedName: key, grid3Count: left.length, ochaCount: right.length });
    } else if (left.length) unmatchedGrid3States.push(...left.map(feature =>
      sourceRow(feature, { code: "statecode", name: "statename" }, grid3StateObjectIdField === "FID" ? "uniq_id" : grid3StateObjectIdField)));
    else unmatchedOchaStates.push(...right.map(feature =>
      sourceRow(feature, { code: "adm1_pcode", name: "adm1_en" }, ochaStateObjectIdField)));
  }

  const grid3LgaParentLabelMismatches = grid3Lgas.filter(feature => {
    const p = feature.properties ?? {};
    const parentName = grid3StateByCode.get(get(p, "statecode"));
    return parentName && normalizeAdministrativeLabel(parentName) !== normalizeAdministrativeLabel(get(p, "statename"));
  }).map(feature => sourceRow(feature, { code: "lgacode", name: "lganame", parentCode: "statecode", parentName: "statename" }, "uniq_id"));
  const ochaLgaParentLabelMismatches = ochaLgas.filter(feature => {
    const p = feature.properties ?? {};
    const parentName = ochaStateByCode.get(get(p, "adm1_pcode"));
    return parentName && normalizeAdministrativeLabel(parentName) !== normalizeAdministrativeLabel(get(p, "adm1_en"));
  }).map(feature => sourceRow(feature, { code: "adm2_pcode", name: "adm2_en", parentCode: "adm1_pcode", parentName: "adm1_en" }, ochaLgaObjectIdField));

  const grid3LgaGroups = groupBy(grid3Lgas, feature => {
    const p = feature.properties ?? {};
    const parentName = grid3StateByCode.get(get(p, "statecode"));
    const lgaName = normalizeAdministrativeLabel(get(p, "lganame"));
    const parentLabelMatches = parentName && normalizeAdministrativeLabel(parentName) === normalizeAdministrativeLabel(get(p, "statename"));
    return parentLabelMatches && lgaName ? `${normalizeAdministrativeLabel(parentName)}|${lgaName}` : null;
  });
  const ochaLgaGroups = groupBy(ochaLgas, feature => {
    const p = feature.properties ?? {};
    const parentName = ochaStateByCode.get(get(p, "adm1_pcode"));
    const lgaName = normalizeAdministrativeLabel(get(p, "adm2_en"));
    const parentLabelMatches = parentName && normalizeAdministrativeLabel(parentName) === normalizeAdministrativeLabel(get(p, "adm1_en"));
    return parentLabelMatches && lgaName ? `${normalizeAdministrativeLabel(parentName)}|${lgaName}` : null;
  });

  const lgaPairs = [];
  const unmatchedGrid3Lgas = [];
  const unmatchedOchaLgas = [];
  const ambiguousLgas = [];
  const lgaKeys = new Set([...grid3LgaGroups.keys(), ...ochaLgaGroups.keys()]);
  const toGrid3LgaRow = feature => sourceRow(feature, {
    code: "lgacode", name: "lganame", parentCode: "statecode", parentName: "statename",
  }, grid3LgaObjectIdField === "FID" ? "uniq_id" : grid3LgaObjectIdField);
  const toOchaLgaRow = feature => sourceRow(feature, {
    code: "adm2_pcode", name: "adm2_en", parentCode: "adm1_pcode",
    parentName: "adm1_en",
  }, ochaLgaObjectIdField);

  for (const key of [...lgaKeys].sort()) {
    const left = grid3LgaGroups.get(key) ?? [];
    const right = ochaLgaGroups.get(key) ?? [];
    if (left.length === 1 && right.length === 1) {
      lgaPairs.push({
        matchBasis: "NORMALIZED_LGA_NAME_AND_PARENT_STATE_NAME",
        grid3: toGrid3LgaRow(left[0]),
        ocha: toOchaLgaRow(right[0]),
        geometryCompared: false,
        identityVerified: false,
      });
    } else if (left.length > 1 || right.length > 1) {
      ambiguousLgas.push({ normalizedParentAndName: key, grid3Count: left.length, ochaCount: right.length });
    } else if (left.length) unmatchedGrid3Lgas.push(...left.map(toGrid3LgaRow));
    else unmatchedOchaLgas.push(...right.map(toOchaLgaRow));
  }

  const missingGrid3LgaParents = grid3Lgas.filter(feature =>
    !grid3StateByCode.has(get(feature.properties, "statecode"))).map(toGrid3LgaRow);
  const missingOchaLgaParents = ochaLgas.filter(feature =>
    !ochaStateByCode.has(get(feature.properties, "adm1_pcode"))).map(toOchaLgaRow);

  return {
    reportType: "GRID3_OCHA_ADMINISTRATIVE_INVENTORY_COMPARISON",
    schemaVersion: 1,
    outcome: unmatchedGrid3States.length || unmatchedOchaStates.length || ambiguousStates.length ||
      unmatchedGrid3Lgas.length || unmatchedOchaLgas.length || ambiguousLgas.length ||
      missingGrid3LgaParents.length || missingOchaLgaParents.length ||
      grid3LgaParentLabelMismatches.length || ochaLgaParentLabelMismatches.length
      ? "REVIEW_REQUIRED"
      : "NAME_HIERARCHY_COMPARISON_COMPLETE",
    identityVerified: false,
    mappingsGenerated: false,
    geometryCompared: false,
    counts: {
      grid3States: grid3States.length,
      ochaStates: ochaStates.length,
      stateNamePairs: statePairs.length,
      unmatchedGrid3States: unmatchedGrid3States.length,
      unmatchedOchaStates: unmatchedOchaStates.length,
      ambiguousStateGroups: ambiguousStates.length,
      grid3Lgas: grid3Lgas.length,
      ochaLgas: ochaLgas.length,
      lgaNameParentPairs: lgaPairs.length,
      unmatchedGrid3Lgas: unmatchedGrid3Lgas.length,
      unmatchedOchaLgas: unmatchedOchaLgas.length,
      ambiguousLgaGroups: ambiguousLgas.length,
      missingGrid3LgaParents: missingGrid3LgaParents.length,
      missingOchaLgaParents: missingOchaLgaParents.length,
      grid3LgaParentLabelMismatches: grid3LgaParentLabelMismatches.length,
      ochaLgaParentLabelMismatches: ochaLgaParentLabelMismatches.length,
    },
    statePairs,
    lgaPairs,
    unmatchedGrid3States,
    unmatchedOchaStates,
    ambiguousStates,
    unmatchedGrid3Lgas,
    unmatchedOchaLgas,
    ambiguousLgas,
    missingGrid3LgaParents,
    missingOchaLgaParents,
    grid3LgaParentLabelMismatches,
    ochaLgaParentLabelMismatches,
    limitations: [
      "This report compares source inventories using normalized names and parent-State labels only.",
      "It does not compare polygon coordinates, calculate overlap, establish spatial equivalence, or verify administrative identity.",
      "A pair is a research lead only. OCHA P-codes, GRID3 codes, and Logistic Hub canonical IDs remain separate namespaces.",
      "No crosswalk mappings are created or approved, and no database, canonical geography, or ServiceZone is changed.",
    ],
    safety: {
      databaseReadOnly: true,
      databaseMutationPerformed: false,
      mappingsGenerated: false,
      mappingsApproved: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
    },
  };
}
