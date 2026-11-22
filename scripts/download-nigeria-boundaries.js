import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUTPUT_DIR = resolve(process.cwd(), "data/reference/nigeria");
const CHUNK_SIZE = 250;
const SOURCES = [
  {
    key: "states",
    url: "https://services3.arcgis.com/BU6Aadhn6tbBEdyk/ArcGIS/rest/services/NGA_State_Boundaries_V2/FeatureServer/0",
    expectedCount: 37,
    requiredFields: ["statename", "statecode"],
    nameField: "statename",
  },
  {
    key: "lgas",
    url: "https://services3.arcgis.com/BU6Aadhn6tbBEdyk/arcgis/rest/services/NGA_LGA_Boundaries_2/FeatureServer/0",
    expectedCount: 774,
    requiredFields: ["lganame", "lgacode", "statename", "statecode"],
    nameField: "lganame",
  },
];

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function buildArcGisLayerSnapshot(metadata, layerUrl) {
  const objectIdField = metadata.objectIdField
    ?? metadata.fields?.find(field => field.type === "esriFieldTypeOID")?.name;
  if (!objectIdField) throw new Error(`ArcGIS layer ${layerUrl} does not expose an ObjectID field.`);

  const lastEditDate = metadata.editingInfo?.lastEditDate;
  if (!Number.isFinite(lastEditDate)) {
    throw new Error(`ArcGIS layer ${layerUrl} does not expose editingInfo.lastEditDate; a stable acquisition cannot be established.`);
  }

  const snapshot = {
    layerUrl,
    id: metadata.id ?? null,
    name: metadata.name ?? null,
    geometryType: metadata.geometryType ?? null,
    spatialReference: metadata.spatialReference ?? null,
    objectIdField,
    fields: metadata.fields ?? [],
    editingInfo: metadata.editingInfo ?? null,
    capabilities: metadata.capabilities ?? null,
    maxRecordCount: metadata.maxRecordCount ?? null,
  };
  return { snapshot, sha256: sha256(stableStringify(snapshot)), objectIdField };
}

export function assertSameArcGisSnapshot(before, after, layerKey) {
  if (before.sha256 !== after.sha256) {
    throw new Error(`${layerKey}: ArcGIS layer metadata changed during acquisition; discard this snapshot and retry.`);
  }
}

export function normalizeObjectIdInventory(objectIds, layerKey) {
  if (!Array.isArray(objectIds) || objectIds.length === 0) {
    throw new Error(`${layerKey}: ArcGIS returned an empty or invalid ObjectID inventory.`);
  }
  const normalized = objectIds.map(id => String(id));
  if (normalized.some(id => !id || id === "null" || id === "undefined")) {
    throw new Error(`${layerKey}: ObjectID inventory contains an empty identifier.`);
  }
  if (new Set(normalized).size !== normalized.length) {
    throw new Error(`${layerKey}: ObjectID inventory contains duplicates.`);
  }
  return normalized.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export function assertSameObjectIdInventory(before, after, layerKey) {
  if (stableStringify(before) !== stableStringify(after)) {
    throw new Error(`${layerKey}: ObjectID inventory changed during acquisition; discard this snapshot and retry.`);
  }
}

export function verifyDownloadedObjectIds(features, objectIdField, expectedIds, layerKey) {
  const actualIds = features.map(feature => {
    const value = feature.properties?.[objectIdField]
      ?? feature.properties?.[objectIdField.toLowerCase()];
    if (value === undefined || value === null || value === "") {
      throw new Error(`${layerKey}: downloaded feature is missing ObjectID ${objectIdField}.`);
    }
    return String(value);
  });
  const normalized = normalizeObjectIdInventory(actualIds, layerKey);
  assertSameObjectIdInventory(expectedIds, normalized, layerKey);
}

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Source request failed (${response.status}) for ${url}`);
  const payload = await response.json();
  if (payload.error) throw new Error(`ArcGIS source error: ${payload.error.message ?? JSON.stringify(payload.error)}`);
  return payload;
}

async function getObjectIds(source) {
  const idsUrl = new URL(`${source.url}/query`);
  idsUrl.search = new URLSearchParams({ where: "1=1", returnIdsOnly: "true", f: "json" }).toString();
  const payload = await getJson(idsUrl.toString());
  return normalizeObjectIdInventory(payload.objectIds, source.key);
}

async function inspectLayer(source) {
  const metadataRaw = await getJson(`${source.url}?f=pjson`);
  const metadata = buildArcGisLayerSnapshot(metadataRaw, source.url);
  if (metadataRaw.geometryType !== "esriGeometryPolygon") {
    throw new Error(`${source.key}: expected polygon geometry.`);
  }

  const wkid = metadataRaw.spatialReference?.latestWkid ?? metadataRaw.spatialReference?.wkid;
  if (wkid !== 4326) throw new Error(`${source.key}: expected WGS84 (EPSG:4326), received WKID ${wkid}.`);

  const fields = new Set((metadataRaw.fields ?? []).map(field => field.name.toLowerCase()));
  for (const field of source.requiredFields) {
    if (!fields.has(field.toLowerCase())) throw new Error(`${source.key}: required source field "${field}" is missing.`);
  }

  const objectIds = await getObjectIds(source);
  if (objectIds.length !== source.expectedCount) {
    throw new Error(`${source.key}: expected ${source.expectedCount} source records, received ${objectIds.length}.`);
  }

  return { metadata, objectIds };
}

async function downloadLayer(source, baseline) {
  const features = [];
  for (let offset = 0; offset < baseline.objectIds.length; offset += CHUNK_SIZE) {
    const ids = baseline.objectIds.slice(offset, offset + CHUNK_SIZE).join(",");
    const query = new URLSearchParams({
      objectIds: ids,
      outFields: "*",
      returnGeometry: "true",
      outSR: "4326",
      f: "geojson",
    });
    const page = await getJson(`${source.url}/query?${query.toString()}`);
    if (!Array.isArray(page.features)) {
      throw new Error(`${source.key}: source response did not contain GeoJSON features.`);
    }
    features.push(...page.features);
  }

  if (features.length !== source.expectedCount) {
    throw new Error(`${source.key}: expected ${source.expectedCount} downloaded features, received ${features.length}.`);
  }
  verifyDownloadedObjectIds(features, baseline.metadata.objectIdField, baseline.objectIds, source.key);

  const seenIds = new Set();
  for (const feature of features) {
    const properties = feature.properties ?? {};
    const name = properties[source.nameField];
    const sourceId = properties.uniq_id ?? properties.FID ?? properties.OBJECTID;
    if (typeof name !== "string" || !name.trim()) throw new Error(`${source.key}: feature is missing its administrative name.`);
    if (sourceId === undefined || sourceId === null || sourceId === "") {
      throw new Error(`${source.key}: feature "${name}" is missing a stable source identifier.`);
    }
    if (seenIds.has(String(sourceId))) throw new Error(`${source.key}: duplicate source feature identifier ${sourceId}.`);
    seenIds.add(String(sourceId));
    if (!feature.geometry || !["Polygon", "MultiPolygon"].includes(feature.geometry.type)) {
      throw new Error(`${source.key}: feature "${name}" does not contain Polygon/MultiPolygon geometry.`);
    }
  }

  return {
    featureCollection: { type: "FeatureCollection", name: `GRID3 Nigeria ${source.key}`, features },
    metadata: {
      ...baseline.metadata.snapshot,
      metadataSha256: baseline.metadata.sha256,
      objectIdInventorySha256: sha256(stableStringify(baseline.objectIds)),
      objectIds: baseline.objectIds,
      objectIdCount: baseline.objectIds.length,
      acquisitionQuery: {
        where: "1=1",
        outFields: "*",
        returnGeometry: true,
        outSR: 4326,
        format: "geojson",
        chunkSize: CHUNK_SIZE,
      },
    },
  };
}

async function verifyLayerUnchanged(source, baseline) {
  const objectIdsAfter = await getObjectIds(source);
  assertSameObjectIdInventory(baseline.objectIds, objectIdsAfter, source.key);
  const metadataAfterRaw = await getJson(`${source.url}?f=pjson`);
  const metadataAfter = buildArcGisLayerSnapshot(metadataAfterRaw, source.url);
  assertSameArcGisSnapshot(baseline.metadata, metadataAfter, source.key);
}

export async function downloadNigeriaBoundaryReferenceData({ outputDir = OUTPUT_DIR } = {}) {
  await mkdir(outputDir, { recursive: true });
  const files = {};
  const sourceMetadata = {};
  const acquisitionStartedAt = new Date().toISOString();

  const baselines = new Map();
  for (const source of SOURCES) {
    baselines.set(source.key, await inspectLayer(source));
  }

  const stagedFiles = [];
  for (const source of SOURCES) {
    const downloaded = await downloadLayer(source, baselines.get(source.key));
    const filename = `grid3-nigeria-${source.key}.geojson`;
    const serialized = `${JSON.stringify(downloaded.featureCollection)}\n`;
    stagedFiles.push({ filename, serialized });
    files[source.key] = {
      filename,
      featureCount: downloaded.featureCollection.features.length,
      sha256: sha256(serialized),
    };
    sourceMetadata[source.key] = downloaded.metadata;
  }

  for (const source of SOURCES) {
    await verifyLayerUnchanged(source, baselines.get(source.key));
    sourceMetadata[source.key].verifiedUnchangedAfterDownload = true;
  }
  const acquisitionCompletedAt = new Date().toISOString();

  const manifest = {
    dataset: "GRID3 Nigeria Operational Administrative Boundaries",
    sourceSnapshotType: "LIVE_ARCGIS_LAYER_CAPTURE",
    sourceReleaseNote: "GRID3 catalogue attribution references the December 2020 operational boundary release. This acquisition captures the live ArcGIS layer state at retrieval time; it is not represented as a frozen December 2020 export.",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "eHealth Africa and Proxy Logics. 2020. Nigeria Operational State and Local Government Area Boundaries. Geo-Referenced Infrastructure and Demographic Data for Development (GRID3). https://grid3.gov.ng/",
    sources: SOURCES.map(({ key, url, expectedCount, requiredFields }) => ({ key, url, expectedCount, requiredFields })),
    sourceMetadata,
    acquisitionStartedAt,\n    acquisitionCompletedAt,\n    retrievedAt: acquisitionCompletedAt,
    spatialReference: "EPSG:4326",
    acquisitionIntegrity: {
      metadataCapturedForAllLayersBeforeAndAfterAcquisition: true,
      objectIdInventoryCapturedForAllLayersBeforeAndAfterAcquisition: true,
      everyRequestedObjectIdReturnedExactlyOnce: true,
      metadataAndInventoryChangesCauseAcquisitionFailure: true,
    },
    intendedUse: "Administrative reference display and boundary reconciliation only; not a gazetted legal boundary or service-zone definition.",
    files,
  };

  for (const { filename, serialized } of stagedFiles) {
    await writeFile(resolve(outputDir, filename), serialized, "utf8");
  }
  await writeFile(resolve(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  downloadNigeriaBoundaryReferenceData()
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
