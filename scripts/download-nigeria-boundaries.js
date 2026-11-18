import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`Source request failed (${response.status}) for ${url}`);
  }
  const payload = await response.json();
  if (payload.error) {
    throw new Error(`ArcGIS source error: ${payload.error.message ?? JSON.stringify(payload.error)}`);
  }
  return payload;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function downloadLayer(source) {
  const metadata = await getJson(`${source.url}?f=pjson`);
  if (metadata.geometryType !== "esriGeometryPolygon") {
    throw new Error(`${source.key}: expected polygon geometry.`);
  }

  const wkid = metadata.spatialReference?.latestWkid ?? metadata.spatialReference?.wkid;
  if (wkid !== 4326) {
    throw new Error(`${source.key}: expected WGS84 (EPSG:4326), received WKID ${wkid}.`);
  }

  const fields = new Set((metadata.fields ?? []).map(field => field.name.toLowerCase()));
  for (const field of source.requiredFields) {
    if (!fields.has(field.toLowerCase())) {
      throw new Error(`${source.key}: required source field "${field}" is missing.`);
    }
  }

  const idsUrl = new URL(`${source.url}/query`);
  idsUrl.search = new URLSearchParams({
    where: "1=1",
    returnIdsOnly: "true",
    f: "json",
  }).toString();
  const idPayload = await getJson(idsUrl.toString());
  const objectIds = idPayload.objectIds ?? [];
  if (objectIds.length !== source.expectedCount) {
    throw new Error(
      `${source.key}: expected ${source.expectedCount} source records, received ${objectIds.length}.`,
    );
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
    if (!Array.isArray(page.features)) {
      throw new Error(`${source.key}: source response did not contain GeoJSON features.`);
    }
    features.push(...page.features);
  }

  if (features.length !== source.expectedCount) {
    throw new Error(
      `${source.key}: expected ${source.expectedCount} downloaded features, received ${features.length}.`,
    );
  }

  const seenIds = new Set();
  for (const feature of features) {
    const properties = feature.properties ?? {};
    const name = properties[source.nameField];
    const sourceId = properties.uniq_id ?? properties.FID ?? properties.OBJECTID;
    if (typeof name !== "string" || !name.trim()) {
      throw new Error(`${source.key}: feature is missing its administrative name.`);
    }
    if (sourceId === undefined || sourceId === null || sourceId === "") {
      throw new Error(`${source.key}: feature "${name}" is missing a stable source identifier.`);
    }
    if (seenIds.has(String(sourceId))) {
      throw new Error(`${source.key}: duplicate source feature identifier ${sourceId}.`);
    }
    seenIds.add(String(sourceId));

    if (!feature.geometry || !["Polygon", "MultiPolygon"].includes(feature.geometry.type)) {
      throw new Error(
        `${source.key}: feature "${name}" does not contain Polygon/MultiPolygon geometry.`,
      );
    }
  }

  return {
    featureCollection: {
      type: "FeatureCollection",
      name: `GRID3 Nigeria ${source.key}`,
      features,
    },
    metadata: {
      layerName: metadata.name ?? null,
      description: metadata.description ?? null,
      geometryType: metadata.geometryType,
      spatialReference: metadata.spatialReference,
      lastEditDate: metadata.editingInfo?.lastEditDate ?? null,
      dataLastEditDate: metadata.editingInfo?.dataLastEditDate ?? null,
      schemaLastEditDate: metadata.editingInfo?.schemaLastEditDate ?? null,
      fields: (metadata.fields ?? []).map(field => field.name),
    },
  };
}

export async function downloadNigeriaBoundaryReferenceData({ outputDir = OUTPUT_DIR } = {}) {
  await mkdir(outputDir, { recursive: true });
  const files = {};
  const sourceMetadata = {};

  for (const source of SOURCES) {
    const downloaded = await downloadLayer(source);
    const filename = `grid3-nigeria-${source.key}.geojson`;
    const path = resolve(outputDir, filename);
    const serialized = `${JSON.stringify(downloaded.featureCollection)}\n`;
    await writeFile(path, serialized, "utf8");

    files[source.key] = {
      filename,
      featureCount: downloaded.featureCollection.features.length,
      sha256: sha256(serialized),
    };
    sourceMetadata[source.key] = downloaded.metadata;
  }

  const manifest = {
    dataset: "GRID3 Nigeria Operational Administrative Boundaries",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution:
      "eHealth Africa and Proxy Logics. 2020. Nigeria Operational State and Local Government Area Boundaries. Geo-Referenced Infrastructure and Demographic Data for Development (GRID3). https://grid3.gov.ng/",
    sources: SOURCES.map(({ key, url, expectedCount, requiredFields }) => ({
      key,
      url,
      expectedCount,
      requiredFields,
    })),
    sourceMetadata,
    retrievedAt: new Date().toISOString(),
    spatialReference: "EPSG:4326",
    intendedUse:
      "Administrative reference display and boundary reconciliation only; not a gazetted legal boundary or service-zone definition.",
    files,
  };

  const manifestPath = resolve(outputDir, "manifest.json");
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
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
