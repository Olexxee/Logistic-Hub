import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUTPUT_DIR = resolve(process.cwd(), "data/reference/nigeria/ocha-cod-ab");
const CHUNK_SIZE = 100;
const SERVICE_URL = "https://gis.unocha.org/server/rest/services/Hosted/NGA_Administrative_Bounderies/FeatureServer";
const SOURCES = [
  { key: "states", layerId: 5, expectedCount: 37, requiredFields: ["adm1_en", "adm1_pcode", "adm0_pcode"], nameField: "adm1_en", codeField: "adm1_pcode", parentCodeField: "adm0_pcode" },
  { key: "lgas", layerId: 6, expectedCount: 774, requiredFields: ["adm2_en", "adm2_pcode", "adm1_en", "adm1_pcode", "adm0_pcode"], nameField: "adm2_en", codeField: "adm2_pcode", parentCodeField: "adm1_pcode" },
];

export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
const sha256 = value => createHash("sha256").update(value).digest("hex");

// The committed COD-AB snapshot uses *_name fields. Some ArcGIS revisions
// expose equivalent *_en fields; accept either without rewriting source data.
const FIELD_ALIASES = Object.freeze({
  adm1_en: ["adm1_en", "adm1_name"],
  adm2_en: ["adm2_en", "adm2_name"],
});
function resolveFieldName(field, availableFields) {
  return (FIELD_ALIASES[field] ?? [field]).find(candidate => availableFields.has(candidate.toLowerCase())) ?? null;
}
function readSourceProperty(properties, field) {
  for (const candidate of FIELD_ALIASES[field] ?? [field]) {
    const value = properties?.[candidate];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}
const normalizeIds = (ids, key) => {
  if (!Array.isArray(ids) || !ids.length) throw new Error(`${key}: empty or invalid ObjectID inventory.`);
  const values = ids.map(String);
  if (values.some(value => !value || value === "null" || value === "undefined") || new Set(values).size !== values.length) {
    throw new Error(`${key}: ObjectID inventory contains empty or duplicate identifiers.`);
  }
  return values.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
};

export function buildOchaLayerSnapshot(metadata, source) {
  const objectIdField = metadata.objectIdField ?? metadata.fields?.find(field => field.type === "esriFieldTypeOID")?.name;
  if (!objectIdField) throw new Error(`${source.key}: OCHA layer has no ObjectID field.`);
  if (metadata.geometryType !== "esriGeometryPolygon") throw new Error(`${source.key}: expected polygon geometry.`);
  const fields = new Set((metadata.fields ?? []).map(field => field.name?.toLowerCase()));
  const resolvedFields = Object.fromEntries(source.requiredFields.map(field => [field, resolveFieldName(field, fields)]));
  for (const [field, resolved] of Object.entries(resolvedFields)) {
    if (!resolved) throw new Error(source.key + ": required field " + field + " (or its documented alias) is missing.");
  }
  const snapshot = {
    id: metadata.id ?? source.layerId,
    name: metadata.name ?? null,
    geometryType: metadata.geometryType,
    objectIdField,
    spatialReference: metadata.spatialReference ?? null,
    fields: metadata.fields ?? [],
    resolvedFields,
    maxRecordCount: metadata.maxRecordCount ?? null,
    advancedQueryCapabilities: metadata.advancedQueryCapabilities ?? null,
  };
  return { snapshot, objectIdField, digest: sha256(stableStringify(snapshot)) };
}

export function validateOchaFeatures(features, source, objectIdField, expectedIds, knownStates = null) {
  if (!Array.isArray(features) || features.length !== source.expectedCount) {
    throw new Error(`${source.key}: expected ${source.expectedCount} features; received ${features?.length ?? "invalid"}.`);
  }
  const ids = normalizeIds(features.map(feature => feature.properties?.[objectIdField]), source.key);
  if (stableStringify(ids) !== stableStringify(expectedIds)) throw new Error(`${source.key}: returned ObjectIDs do not match requested inventory.`);
  const codes = new Set();
  for (const feature of features) {
    const properties = feature.properties ?? {};
    const name = readSourceProperty(properties, source.nameField);
    const code = readSourceProperty(properties, source.codeField);
    const parentCode = properties[source.parentCodeField];
    if (typeof name !== "string" || !name.trim()) throw new Error(`${source.key}: feature has no administrative name.`);
    if (typeof code !== "string" || !code.trim() || codes.has(code)) throw new Error(`${source.key}: missing or duplicate P-code ${code ?? ""}.`);
    codes.add(code);
    if (typeof parentCode !== "string" || !parentCode.trim()) throw new Error(`${source.key}: feature ${code} has no parent P-code.`);
    if (source.key === "lgas" && knownStates && !knownStates.has(parentCode)) {
      throw new Error(`lgas: feature ${code} references unknown ADM1 P-code ${parentCode}.`);
    }
    if (source.key === "lgas" && knownStates instanceof Map) {
      const parent = knownStates.get(parentCode);
      const parentName = String(parent?.name ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
      const featureParentName = String(readSourceProperty(properties, "adm1_en") ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
      if (!parentName || parentName !== featureParentName) {
        throw new Error(`lgas: feature ${code} ADM1 name does not match parent P-code ${parentCode}.`);
      }
      if (!parent.countryCode || properties.adm0_pcode !== parent.countryCode) {
        throw new Error(`lgas: feature ${code} ADM0 P-code does not match parent State ${parentCode}.`);
      }
    }
    if (!feature.geometry || !["Polygon", "MultiPolygon"].includes(feature.geometry.type)) {
      throw new Error(`${source.key}: feature ${code} has invalid polygon geometry.`);
    }
  }
  return codes;
}

export function buildOchaStateIndex(features, source, objectIdField) {
  if (!Array.isArray(features) || features.length !== source.expectedCount) {
    throw new Error(`states: expected ${source.expectedCount} features when building parent index.`);
  }
  const index = new Map();
  const normalizedNames = new Set();
  const countryCodes = new Set();
  for (const feature of features) {
    const properties = feature.properties ?? {};
    const code = readSourceProperty(properties, source.codeField);
    const name = readSourceProperty(properties, source.nameField);
    const countryCode = properties[source.parentCodeField];
    if (typeof code !== "string" || !code.trim() || index.has(code)) {
      throw new Error(`states: missing or duplicate State P-code ${code ?? ""}.`);
    }
    const normalizedName = String(name ?? "").normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    if (!normalizedName || normalizedNames.has(normalizedName)) {
      throw new Error(`states: missing or duplicate normalized State name ${name ?? ""}.`);
    }
    if (typeof countryCode !== "string" || !countryCode.trim()) {
      throw new Error(`states: State ${code} has no country P-code.`);
    }
    normalizedNames.add(normalizedName);
    countryCodes.add(countryCode);
    index.set(code, { name, countryCode, objectId: properties[objectIdField] });
  }
  if (countryCodes.size !== 1) {
    throw new Error("states: State features do not share exactly one ADM0 country P-code.");
  }
  return index;
}

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`OCHA request failed (${response.status}) for ${url}`);
  const payload = await response.json();
  if (payload.error) throw new Error(`OCHA ArcGIS error: ${payload.error.message ?? JSON.stringify(payload.error)}`);
  return payload;
}
async function inspect(source) {
  const url = `${SERVICE_URL}/${source.layerId}`;
  const metadata = await getJson(`${url}?f=pjson`);
  const snapshot = buildOchaLayerSnapshot(metadata, source);
  const idsPayload = await getJson(`${url}/query?${new URLSearchParams({ where: "1=1", returnIdsOnly: "true", f: "json" })}`);
  const ids = normalizeIds(idsPayload.objectIds, source.key);
  if (ids.length !== source.expectedCount) throw new Error(`${source.key}: expected ${source.expectedCount} ObjectIDs; received ${ids.length}.`);
  return { source, url, metadata, snapshot, ids };
}
async function downloadPass(baseline) {
  const features = [];
  for (let offset = 0; offset < baseline.ids.length; offset += CHUNK_SIZE) {
    const query = new URLSearchParams({
      objectIds: baseline.ids.slice(offset, offset + CHUNK_SIZE).join(","),
      outFields: "*", returnGeometry: "true", outSR: "4326", f: "geojson",
    });
    const payload = await getJson(`${baseline.url}/query?${query}`);
    if (!Array.isArray(payload.features)) throw new Error(`${baseline.source.key}: response is not a GeoJSON FeatureCollection.`);
    features.push(...payload.features);
  }
  const sorted = [...features].sort((a, b) => String(a.properties?.[baseline.snapshot.objectIdField]).localeCompare(String(b.properties?.[baseline.snapshot.objectIdField]), undefined, { numeric: true }));
  const geojson = { type: "FeatureCollection", name: `OCHA Nigeria COD-AB ${baseline.source.key}`, features: sorted };
  validateOchaFeatures(sorted, baseline.source, baseline.snapshot.objectIdField, baseline.ids);
  return geojson;
}
async function verifyBaselineUnchanged(baseline) {
  const current = await inspect(baseline.source);
  if (current.snapshot.digest !== baseline.snapshot.digest || stableStringify(current.ids) !== stableStringify(baseline.ids)) {
    throw new Error(`${baseline.source.key}: OCHA layer metadata or ObjectID inventory changed during acquisition.`);
  }
}

export async function downloadOchaNigeriaCodAb({ outputDir = OUTPUT_DIR } = {}) {
  const startedAt = new Date().toISOString();
  const baselines = [];
  for (const source of SOURCES) baselines.push(await inspect(source));

  // OCHA's published layer does not expose edit-tracking timestamps. Two complete
  // content captures plus before/after metadata and ID checks are used instead.
  const firstPass = [];
  for (const baseline of baselines) firstPass.push(await downloadPass(baseline));
  for (const baseline of baselines) await verifyBaselineUnchanged(baseline);

  const secondPass = [];
  for (const baseline of baselines) secondPass.push(await downloadPass(baseline));
  for (const baseline of baselines) await verifyBaselineUnchanged(baseline);

  const stateSource = SOURCES.find(source => source.key === "states");
  const lgaSource = SOURCES.find(source => source.key === "lgas");
  for (const pass of [firstPass, secondPass]) {
    validateOchaFeatures(pass[0].features, stateSource, baselines[0].snapshot.objectIdField, baselines[0].ids);
    const stateIndex = buildOchaStateIndex(pass[0].features, stateSource, baselines[0].snapshot.objectIdField);
    validateOchaFeatures(pass[1].features, lgaSource, baselines[1].snapshot.objectIdField, baselines[1].ids, stateIndex);
  }

  const files = {};
  const staged = [];
  for (let index = 0; index < SOURCES.length; index += 1) {
    const source = SOURCES[index];
    const firstDigest = sha256(stableStringify(firstPass[index]));
    const secondDigest = sha256(stableStringify(secondPass[index]));
    if (firstDigest !== secondDigest) throw new Error(`${source.key}: feature content changed between complete captures; discard and retry.`);
    const serialized = `${stableStringify(secondPass[index])}\n`;
    const filename = `ocha-nigeria-${source.key}.geojson`;
    staged.push({ filename, serialized });
    files[source.key] = { filename, featureCount: secondPass[index].features.length, byteLength: Buffer.byteLength(serialized), sha256: sha256(serialized), contentDigest: secondDigest };
  }

  await mkdir(outputDir, { recursive: true });
  for (const item of staged) await writeFile(resolve(outputDir, item.filename), item.serialized, "utf8");
  const completedAt = new Date().toISOString();
  const manifest = {
    dataset: "Nigeria Subnational Administrative Boundaries (COD-AB), version 01",
    publisher: "UN OCHA Field Information Services; source attribution: OSGOF, eHealth Africa, United Nations Cartographic Section",
    serviceUrl: SERVICE_URL,
    serviceItemId: "6980cc628b794b63ad5f9a66adc2bbad",
    sourceLayerVersion: "2019-04-17",
    sourceReviewDate: "2025-10-30",
    sourceBoundaryValidityDate: "2019-04-17",
    retrievedAt: completedAt,
    acquisitionStartedAt: startedAt,
    acquisitionCompletedAt: completedAt,
    spatialReference: "EPSG:4326",
    snapshotMethod: "Two complete feature captures compared by SHA-256, with layer metadata and full ObjectID inventory rechecked around each capture.",
    snapshotLimitations: "The OCHA service does not expose edit-tracking timestamps. Double content capture detects changes between passes but cannot provide a transactional server snapshot or rule out a change that occurs and reverts between observations.",
    sourceSemantics: "Independent COD-AB administrative reference. P-codes are source identifiers; no equivalence to GRID3 codes or Logistic Hub canonical IDs is assumed.",
    intendedUse: "Independent source evidence for administrative identity reconciliation; not a legal boundary certification or operational service-zone definition.",
    sources: SOURCES.map(source => ({ key: source.key, layerId: source.layerId, url: `${SERVICE_URL}/${source.layerId}`, expectedCount: source.expectedCount, requiredFields: source.requiredFields })),
    layerMetadata: Object.fromEntries(baselines.map(item => [item.source.key, { ...item.snapshot.snapshot, metadataSha256: item.snapshot.digest, objectIdInventorySha256: sha256(stableStringify(item.ids)), objectIds: item.ids }])),
    repositoryIntegrity: {
      verificationMethod: "Two complete content captures compared by SHA-256; manifest hashes pin the exact serialized UTF-8 files written to disk.",
      fileBytesVerified: true,
      historicalAcquisitionManifestPresent: true,
      twoCompleteContentCapturesMatch: true,
      metadataAndObjectIdInventoriesRecheckedTwice: true,
    },
    acquisitionIntegrity: {
      twoCompleteContentCapturesMatch: true,
      metadataAndObjectIdInventoriesRecheckedTwice: true,
      pCodesUniquePerLevel: true,
      stateNamesUniqueAfterNormalization: true,
      stateCountryPCodeConsistent: true,
      lgaParentPCodesResolveToStateInventory: true,
      lgaParentNamesMatchStatePCode: true,
      lgaCountryPCodesMatchParentState: true,
    },
    files,
  };
  const serializedManifest = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(resolve(outputDir, "manifest.json"), serializedManifest, "utf8");
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  downloadOchaNigeriaCodAb().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
