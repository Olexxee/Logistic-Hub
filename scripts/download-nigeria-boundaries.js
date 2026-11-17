import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUTPUT_DIR = resolve(process.cwd(), "data/reference/nigeria");
const CHUNK_SIZE = 250;
const SOURCES = [
  {
    key: "states",
    url: "https://services3.arcgis.com/BU6Aadhn6tbBEdyk/ArcGIS/rest/services/NGA_State_Boundaries_V2/FeatureServer/0",
    expectedCount: 37,
    requiredFields: ["statename", "statecode"],
  },
  {
    key: "lgas",
    url: "https://services3.arcgis.com/BU6Aadhn6tbBEdyk/arcgis/rest/services/NGA_LGA_Boundaries_2/FeatureServer/0",
    expectedCount: 774,
    requiredFields: ["lganame", "lgacode", "statename", "statecode"],
  },
];

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Source request failed (${response.status}) for ${url}`);
  const payload = await response.json();
  if (payload.error) throw new Error(`ArcGIS source error: ${payload.error.message ?? JSON.stringify(payload.error)}`);
  return payload;
}

async function downloadLayer(source) {
  const metadata = await getJson(`${source.url}?f=pjson`);
  if (metadata.geometryType !== "esriGeometryPolygon") throw new Error(`${source.key}: expected polygon geometry.`);
  const wkid = metadata.spatialReference?.latestWkid ?? metadata.spatialReference?.wkid;
  if (wkid !== 4326) throw new Error(`${source.key}: expected WGS84 (EPSG:4326), received WKID ${wkid}.`);
  const fields = new Set((metadata.fields ?? []).map(field => field.name.toLowerCase()));
  for (const field of source.requiredFields) {
    if (!fields.has(field)) throw new Error(`${source.key}: required source field "${field}" is missing.`);
  }

  const idPayload = await getJson(`${source.url}/query?where=1%3D1&returnIdsOnly=true&f=json`);
  const objectIds = idPayload.objectIds ?? [];
  if (objectIds.length !== source.expectedCount) {
    throw new Error(`${source.key}: expected ${source.expectedCount} source records, received ${objectIds.length}.`);
  }
  const features = [];
  for (let offset = 0; offset < objectIds.length; offset += CHUNK_SIZE) {
    const ids = objectIds.slice(offset, offset + CHUNK_SIZE).join(",");
    const query = new URLSearchParams({
      objectIds: ids,
      outFields: "*",
      returnGeometry: "true",
      outSR: "4326",
      f: "geojson",
    });
    const page = await getJson(`${source.url}/query?${query.toString()}`);
    if (!Array.isArray(page.features)) throw new Error(`${source.key}: source response did not contain GeoJSON features.`);
    features.push(...page.features);
  }
  if (features.length !== source.expectedCount) {
    throw new Error(`${source.key}: expected ${source.expectedCount} downloaded features, received ${features.length}.`);
  }
  const seenIds = new Set();
  for (const feature of features) {
    const properties = feature.properties ?? {};
    const name = source.key === "states" ? properties.statename : properties.lganame;
    const id = properties.uniq_id ?? properties.FID ?? properties.OBJECTID;
    if (!name) throw new Error(`${source.key}: feature is missing its administrative name.`);
    if (id !== undefined && id !== null) {
      if (seenIds.has(String(id))) throw new Error(`${source.key}: duplicate source feature identifier ${id}.`);
      seenIds.add(String(id));
    }
    if (!feature.geometry || !["Polygon", "MultiPolygon"].includes(feature.geometry.type)) {
      throw new Error(`${source.key}: feature "${name}" does not contain Polygon/MultiPolygon geometry.`);
    }
  }
  return {\n    collection: { type: "FeatureCollection", name: `GRID3 Nigeria ${source.key}`, features },\n    metadata: {\n      layerName: metadata.name ?? null,\n      description: metadata.description ?? null,\n      geometryType: metadata.geometryType,\n      spatialReference: metadata.spatialReference,\n      lastEditDate: metadata.editingInfo?.lastEditDate ?? null,\n      dataLastEditDate: metadata.editingInfo?.dataLastEditDate ?? null,\n      schemaLastEditDate: metadata.editingInfo?.schemaLastEditDate ?? null,\n      fields: (metadata.fields ?? []).map(field => field.name),\n    },\n  };
}

export async function downloadNigeriaBoundaryReferenceData({ outputDir = OUTPUT_DIR } = {}) {
  await mkdir(outputDir, { recursive: true });
  const results = {};
  for (const source of SOURCES) {
    const collection = await downloadLayer(source);
    const path = resolve(outputDir, `grid3-nigeria-${source.key}.geojson`);
    await writeFile(path, `${JSON.stringify(collection)}\n`, "utf8");
    results[source.key] = { path, features: collection.features.length };
  }
  const manifest = {
    dataset: "GRID3 Nigeria Operational Administrative Boundaries",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "eHealth Africa and Proxy Logics. 2020. Nigeria Operational State and Local Government Area Boundaries. Geo-Referenced Infrastructure and Demographic Data for Development (GRID3). https://grid3.gov.ng/",
    sources: SOURCES.map(({ key, url, expectedCount, requiredFields }) => ({ key, url, expectedCount, requiredFields })),
    retrievedAt: new Date().toISOString(),
    spatialReference: "EPSG:4326",
    intendedUse: "Administrative reference display and boundary reconciliation only; not a gazetted legal boundary or service-zone definition.",
    files: results,
  };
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
