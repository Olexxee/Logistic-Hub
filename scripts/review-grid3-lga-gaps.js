import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { sha256NormalizedTextLineEndings } from "../src/modules/geography/grid3-source-integrity.js";

const prisma = new PrismaClient();

const root = process.cwd();
const sourceDir = resolve(root, "data/reference/nigeria");
const args = process.argv.slice(2);
const arg = name => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const outputPath = resolve(root, arg("output") ?? "data/reference/nigeria/grid3-lga-gap-review.json");
const normalize = value => String(value ?? "").normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");

const stateAliases = new Map([
  ["fct", "federal capital territory"],
  ["abuja", "federal capital territory"],
  ["federal capital territory", "federal capital territory"],
]);

// These are research leads only. They are deliberately not accepted as identity
// evidence and must be reviewed against source feature IDs, codes and official records.
const historicGapKeys = new Set([
  "osun|ayedire", "kano|nassarawa", "kano|garun malam", "ekiti|ilejemeje",
  "imo|mbatoli", "abia|obi nwga", "imo|onuimo", "cross river|bekwarra",
  "abia|isuikwuato", "osun|atakunmosa east", "bauchi|dambam", "ogun|yewa south",
  "zamfara|birnin magaji kiyaw", "edo|iguegben", "kaduna|makarfi",
  "kogi|olamaboro", "sokoto|wamakko", "ekiti|gbonyin",
  "nasarawa|nasarawa egon", "osun|atakunmosa west", "jigawa|kiri kasama",
  "osun|ayedade", "federal capital territory|municipal area council",
  "rivers|emuoha", "jigawa|birnin kudu", "yobe|tarmuwa",
  "kaduna|zangon kataf", "ogun|yewa north", "oyo|atisbo",
  "niger|munya", "plateau|barkin ladi", "kebbi|bagudu", "rivers|obio akpor",
]);

const reviewedNameLeads = new Map([
  ["abia|isuikwuato", "Isiukwuato"],
  ["ekiti|ilejemeje", "Ilejemeji"],
  ["ekiti|gbonyin", "Aiyekire (Gbonyin)"],
  ["imo|mbatoli", "Mbaitoli"],
  ["imo|onuimo", "Unuimo"],
  ["cross river|bekwarra", "Bekwara"],
  ["bauchi|dambam", "Damban"],
  ["kano|garun malam", "Garum Mallam"],
  ["kano|nassarawa", "Nasarawa"],
  ["edo|iguegben", "Igueben"],
  ["jigawa|birnin kudu", "Birni Kudu"],
  ["jigawa|kiri kasama", "Kiri Kasamma"],
  ["kaduna|makarfi", "Markafi"],
  ["kaduna|zangon kataf", "Zango-Kataf"],
  ["nasarawa|nasarawa egon", "Nasarawa-Eggon"],
  ["ogun|yewa north", "Egbado North"],
  ["ogun|yewa south", "Egbado South"],
  ["osun|ayedade", "Aiyedade"],
  ["osun|ayedire", "Aiyedire"],
  ["federal capital territory|municipal area council", "Abuja Municipal"],
  ["kogi|olamaboro", "Olamabolo"],
  ["kebbi|bagudu", "Bagudo"],
  ["plateau|barkin ladi", "Barikin Ladi"],
  ["rivers|emuoha", "Emohua"],
  ["abia|obi nwga", "Obi Ngwa"],
  ["osun|atakunmosa east", "Atakumosa East"],
  ["osun|atakunmosa west", "Atakumosa West"],
  ["rivers|obio akpor", "Obia/Akpor"],
  ["zamfara|birnin magaji kiyaw", "Birnin Magaji"],
  ["sokoto|wamakko", "Wamako"],
  ["yobe|tarmuwa", "Tarmua"],
  ["niger|munya", "Muya"],
]);

// Statutory corrections are stronger than spelling leads: the cited Act changes
// the legal name of the same LGA. Keep the canonical seed untouched in this
// review-only workflow and expose the instrument as proposal evidence.
const statutoryNameCorrections = new Map([
  ["oyo|atisbo", {
    canonicalName: "Atigbo",
    instrument: "Constitution of the Federal Republic of Nigeria 1999 (Fifth Alteration) (No. 4) Act 2023 (Act No. 15)",
    effectiveDate: "2023-03-03",
    sourceUrl: "https://placng.org/i/wp-content/uploads/2023/05/Constitution-of-the-Federal-Republic-of-Nigeria-1999-Fifth-Alteration-No.-4-Act-2023.pdf",
  }],
]);

const unresolvedHistoricNames = [
  ["Osun", "Atakunmosa East"], ["Osun", "Atakunmosa West"],
  ["Zamfara", "Birnin Magaji-Kiyaw"],
  ["Yobe", "Tarmuwa"], ["Sokoto", "Wamakko"], ["Rivers", "Obio/Akpor"],
  ["Abia", "Obi Nwga"], ["Niger", "Munya"],
];

const readJson = async path => JSON.parse(await readFile(path, "utf8"));
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const first = (properties, keys) => {
  for (const key of keys) {
    const value = properties?.[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return null;
};

async function main() {
  const [stateBytes, lgaBytes, manifest] = await Promise.all([
    readFile(resolve(sourceDir, "grid3-nigeria-states.geojson")),
    readFile(resolve(sourceDir, "grid3-nigeria-lgas.geojson")),
    readJson(resolve(sourceDir, "manifest.json")),
  ]);
  const states = JSON.parse(stateBytes.toString("utf8"));
  const lgas = JSON.parse(lgaBytes.toString("utf8"));
  if (states.type !== "FeatureCollection" || !Array.isArray(states.features) ||
      lgas.type !== "FeatureCollection" || !Array.isArray(lgas.features)) {
    throw new Error("Expected GRID3 State and LGA FeatureCollections with feature arrays.");
  }
  if (states.features.length !== 37 || lgas.features.length !== 774) {
    throw new Error(`Unexpected GRID3 feature counts: ${states.features.length} States and ${lgas.features.length} LGAs.`);
  }
  const actualHashes = {
    states: sha256NormalizedTextLineEndings(stateBytes),
    lgas: sha256NormalizedTextLineEndings(lgaBytes),
  };
  if (actualHashes.states !== manifest.files?.states?.sha256 ||
      actualHashes.lgas !== manifest.files?.lgas?.sha256) {
    throw new Error("GRID3 file content does not match the hashes recorded in manifest.json.");
  }

  const findings = [];
  const countries = await prisma.country.findMany({
    where: { code: "NG" },
    select: { id: true, code: true, name: true },
  });
  const country = countries.length === 1 ? countries[0] : null;
  const databaseStates = country ? await prisma.state.findMany({
    where: { countryId: country.id },
    select: { id: true, countryId: true, code: true, name: true, isActive: true },
    orderBy: [{ code: "asc" }, { id: "asc" }],
  }) : [];
  const databaseLgas = databaseStates.length ? await prisma.lGA.findMany({
    where: { stateId: { in: databaseStates.map(state => state.id) } },
    select: { id: true, stateId: true, code: true, name: true },
    orderBy: [{ code: "asc" }, { id: "asc" }],
  }) : [];
  const canonicalDatabaseSnapshot = { country, states: databaseStates, lgas: databaseLgas };
  const canonicalDatabaseSnapshotSha256 = createHash("sha256")
    .update(stable(canonicalDatabaseSnapshot))
    .digest("hex");
  if (countries.length !== 1) findings.push({ code: "CANONICAL_NIGERIA_COUNTRY_NOT_UNIQUE", matches: countries.length });
  if (databaseStates.length !== 37) findings.push({ code: "CANONICAL_STATE_COUNT_MISMATCH", expected: 37, actual: databaseStates.length });
  if (databaseLgas.length !== 774) findings.push({ code: "CANONICAL_LGA_COUNT_MISMATCH", expected: 774, actual: databaseLgas.length });
  const databaseStatesByCode = new Map();
  for (const state of databaseStates) {
    databaseStatesByCode.set(state.code, [...(databaseStatesByCode.get(state.code) ?? []), state]);
  }
  const databaseLgasByCode = new Map();
  for (const lga of databaseLgas) {
    if (!lga.code) continue;
    databaseLgasByCode.set(lga.code, [...(databaseLgasByCode.get(lga.code) ?? []), lga]);
  }
  const canonicalStates = new Map(nigeriaGeography.map(state => [normalize(state.name), state]));
  const canonicalByStateAndName = new Map();
  for (const state of nigeriaGeography) {
    for (const lga of state.lgas ?? []) {
      canonicalByStateAndName.set(`${normalize(state.name)}|${normalize(lga.name)}`, { state, lga });
    }
  }
  const rows = [];
  const sourceLgaIdCounts = new Map();
  for (const feature of lgas.features) {
    const id = first(feature.properties ?? {}, ["uniq_id", "FID", "OBJECTID"]);
    if (id) sourceLgaIdCounts.set(id, (sourceLgaIdCounts.get(id) ?? 0) + 1);
  }
  const seenHistoricGapKeys = new Set();
  const unresolvedByKey = new Map(unresolvedHistoricNames.map(([stateName, lgaName]) => [
    `${normalize(stateName)}|${normalize(lgaName)}`, {
      stateName, lgaName,
      reason: "No approved alias is configured; canonical counterpart must be established before proposing a mapping.",
    },
  ]));
  const markUnresolved = (stateName, lgaName, reason) => {
    const key = `${normalize(stateName)}|${normalize(lgaName)}`;
    unresolvedByKey.set(key, { stateName, lgaName, reason });
  };
  const sourceStatesByCode = new Map();
  const sourceStateIds = new Map();
  for (const feature of states.features) {
    const properties = feature.properties ?? {};
    const code = first(properties, ["statecode", "state_code"]);
    const featureId = first(properties, ["uniq_id", "FID", "OBJECTID"]);
    if (featureId) sourceStateIds.set(featureId, (sourceStateIds.get(featureId) ?? 0) + 1);
    if (!code) continue;
    sourceStatesByCode.set(code, [...(sourceStatesByCode.get(code) ?? []), feature]);
  }

  for (const feature of lgas.features) {
    const p = feature.properties ?? {};
    const sourceFeatureId = first(p, ["uniq_id", "FID", "OBJECTID"]);
    const sourceCode = first(p, ["lgacode", "lga_code"]);
    const sourceStateCode = first(p, ["statecode", "state_code"]);
    const sourceStateName = first(p, ["statename", "state_name", "shapeGroupName", "NAME_1"]);
    const sourceLgaName = first(p, ["lganame", "lga_name", "shapeName", "NAME_2", "name"]);
    const uniqueSourceFeatureId = Boolean(sourceFeatureId) && sourceLgaIdCounts.get(sourceFeatureId) === 1;
    if (!sourceFeatureId) findings.push({ code: "SOURCE_FEATURE_ID_MISSING", sourceStateName, sourceLgaName });
    else if (!uniqueSourceFeatureId) findings.push({ code: "SOURCE_FEATURE_ID_DUPLICATE", sourceFeatureId, matches: sourceLgaIdCounts.get(sourceFeatureId) ?? 0 });

    const stateKey = normalize(sourceStateName);
    const canonicalStateName = stateAliases.get(stateKey) ?? stateKey;
    const canonicalState = canonicalStates.get(canonicalStateName);
    const gapKey = `${canonicalStateName}|${normalize(sourceLgaName)}`;
    if (!historicGapKeys.has(gapKey)) continue;
    seenHistoricGapKeys.add(gapKey);
    if (!uniqueSourceFeatureId || !sourceCode || !sourceStateCode) {
      findings.push({ code: "SOURCE_LGA_IDENTITY_FIELDS_INCOMPLETE", sourceFeatureId, sourceStateName, sourceLgaName });
      markUnresolved(sourceStateName, sourceLgaName, "The source feature ID, LGA code, or parent State code is missing or duplicated.");
      continue;
    }
    const sourceParentMatches = sourceStatesByCode.get(sourceStateCode) ?? [];
    if (sourceParentMatches.length !== 1) {
      findings.push({ code: "SOURCE_PARENT_STATE_CODE_NOT_UNIQUE", sourceFeatureId, sourceParentStateCode: sourceStateCode, matches: sourceParentMatches.length });
      markUnresolved(sourceStateName, sourceLgaName, "The source parent State code does not resolve to exactly one GRID3 State feature.");
      continue;
    }
    const sourceParentProperties = sourceParentMatches[0].properties ?? {};
    const sourceParentName = first(sourceParentProperties, ["statename", "state_name", "shapeName", "NAME_1", "name"]);
    if (normalize(sourceParentName) !== stateKey) {
      findings.push({ code: "SOURCE_PARENT_STATE_NAME_MISMATCH", sourceFeatureId, sourceStateName, sourceParentName });
      markUnresolved(sourceStateName, sourceLgaName, "The LGA parent State label disagrees with its GRID3 parent State feature.");
      continue;
    }
    const sourceParentFeatureId = first(sourceParentProperties, ["uniq_id", "FID", "OBJECTID"]);
    if (!sourceParentFeatureId || sourceStateIds.get(sourceParentFeatureId) !== 1) {
      findings.push({ code: "SOURCE_PARENT_STATE_FEATURE_ID_NOT_UNIQUE", sourceFeatureId, sourceParentFeatureId });
      markUnresolved(sourceStateName, sourceLgaName, "The parent GRID3 State feature ID is missing or duplicated.");
      continue;
    }
    const statutoryCorrection = statutoryNameCorrections.get(gapKey) ?? null;
    const aliasTarget = reviewedNameLeads.get(gapKey) ?? statutoryCorrection?.canonicalName;
    const targetName = aliasTarget ?? sourceLgaName;
    const target = canonicalByStateAndName.get(`${canonicalStateName}|${normalize(targetName)}`);
    if (!canonicalState || !target || target.state.sourceId !== canonicalState.sourceId) {
      findings.push({ code: "CANONICAL_LGA_CANDIDATE_NOT_FOUND", sourceFeatureId, sourceStateName, sourceLgaName, proposedCanonicalName: targetName });
      markUnresolved(sourceStateName, sourceLgaName, "No unique canonical LGA exists under the expected canonical State for this proposed name.");
      continue;
    }
    const canonicalDatabaseStateMatches = databaseStatesByCode.get(target.state.code) ?? [];
    if (canonicalDatabaseStateMatches.length !== 1) {
      findings.push({ code: "CANONICAL_DATABASE_STATE_NOT_UNIQUE", sourceFeatureId, canonicalStateCode: target.state.code, matches: canonicalDatabaseStateMatches.length });
      markUnresolved(sourceStateName, sourceLgaName, "The canonical State code does not resolve to exactly one seeded database State.");
      continue;
    }
    const canonicalDatabaseState = canonicalDatabaseStateMatches[0];
    const canonicalDatabaseLgaMatches = databaseLgasByCode.get(target.lga.code) ?? [];
    const canonicalDatabaseLgaScoped = canonicalDatabaseLgaMatches.filter(lga => lga.stateId === canonicalDatabaseState.id);
    if (canonicalDatabaseLgaMatches.length !== 1 || canonicalDatabaseLgaScoped.length !== 1) {
      findings.push({ code: "CANONICAL_DATABASE_LGA_NOT_UNIQUE_OR_WRONG_PARENT", sourceFeatureId, canonicalLgaCode: target.lga.code, globalMatches: canonicalDatabaseLgaMatches.length, parentMatches: canonicalDatabaseLgaScoped.length });
      markUnresolved(sourceStateName, sourceLgaName, "The canonical LGA code does not resolve to exactly one seeded database LGA under the expected State.");
      continue;
    }
    const canonicalDatabaseLga = canonicalDatabaseLgaScoped[0];

    rows.push({
      level: "LGA",
      sourceFeatureId,
      sourceCode,
      sourceParentStateCode: sourceStateCode,
      sourceParentFeatureId,
      sourceStateName,
      sourceLgaName,
      canonicalState: { sourceId: target.state.sourceId, code: target.state.code, name: target.state.name, databaseId: canonicalDatabaseState.id },
      canonicalLga: { sourceId: target.lga.sourceId, code: target.lga.code, name: target.lga.name, databaseId: canonicalDatabaseLga.id },
      candidateBasis: statutoryCorrection
        ? "STATUTORY_NAME_CORRECTION"
        : aliasTarget ? "CURATED_RESEARCH_NAME_LEAD" : "EXACT_NORMALIZED_NAME",
      ...(statutoryCorrection ? {
        identityEvidence: {
          instrument: statutoryCorrection.instrument,
          effectiveDate: statutoryCorrection.effectiveDate,
          sourceUrl: statutoryCorrection.sourceUrl,
          rationale: "The Act substitutes Atisbo for Atigbo in the First Schedule; this is a statutory correction to the LGA name, not a separate administrative unit.",
        },
      } : {}),
      reviewStatus: "PENDING_HUMAN_REVIEW",
      evidenceRequired: [
        "Confirm exact GRID3 feature identity and source code",
        "Confirm canonical LGA identity against an authoritative administrative source",
        "Confirm parent State identity",
        "Record reviewer, date, source URL and rationale",
      ],
    });
    unresolvedByKey.delete(gapKey);
  }

  for (const key of historicGapKeys) {
    if (seenHistoricGapKeys.has(key)) continue;
    const [stateName, lgaName] = key.split("|");
    markUnresolved(stateName, lgaName, "The expected historical source LGA was not found in the downloaded GRID3 feature collection.");
  }
  const unmatchedExpected = [...unresolvedByKey.values()].sort((a, b) =>
    a.stateName.localeCompare(b.stateName) || a.lgaName.localeCompare(b.lgaName));
  const duplicateTargets = new Map();
  for (const row of rows) {
    const key = row.canonicalLga.sourceId;
    duplicateTargets.set(key, (duplicateTargets.get(key) ?? 0) + 1);
  }
  for (const row of rows) {
    if (duplicateTargets.get(row.canonicalLga.sourceId) > 1) {
      findings.push({ code: "MULTIPLE_SOURCE_FEATURES_TARGET_SAME_CANONICAL_LGA", sourceFeatureId: row.sourceFeatureId, canonicalLgaSourceId: row.canonicalLga.sourceId });
    }
  }

  const report = {
    reportType: "GRID3_LGA_GAP_REVIEW_PROPOSALS",
    generatedAt: new Date().toISOString(),
    source: {
      dataset: manifest.dataset ?? null,
      retrievedAt: manifest.retrievedAt ?? null,
      stateSha256: manifest.files?.states?.sha256 ?? null,
      lgaSha256: manifest.files?.lgas?.sha256 ?? null,
    },
    canonical: { name: NIGERIA_GEOGRAPHY_SOURCE.name, version: NIGERIA_GEOGRAPHY_SOURCE.version },
    canonicalDatabaseSnapshot: { countryId: country?.id ?? null, states: databaseStates.length, lgas: databaseLgas.length, sha256: canonicalDatabaseSnapshotSha256 },
    counts: {
      sourceLgas: lgas.features.length,
      proposedReviewRows: rows.length,
      unresolvedHistoricNames: unmatchedExpected.length,
      findings: findings.length,
    },
    proposals: rows,
    unresolvedHistoricNames: unmatchedExpected,
    findings,
    safety: {
      databaseReadOnly: true,
      databaseMutationPerformed: false,
      crosswalkFileModified: false,
      mappingsApproved: false,
      canonicalRecordsCreatedOrChanged: false,
      serviceZonesModified: false,
      note: "This is a human-review proposal report, not an importable or approved crosswalk. Name similarity is not proof of administrative identity.",
    },
  };
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ outputPath, counts: report.counts, findings: findings.length }, null, 2));
  if (findings.length) process.exitCode = 2;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
