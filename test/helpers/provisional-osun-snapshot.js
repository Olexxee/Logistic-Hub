import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { classifyPointInValidatedServiceZoneBoundary } from "../../src/modules/geography/geojson-boundary.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../../src/modules/geography/nigeria-boundary-attestation.js";

export const PROVISIONAL_CROSSWALK_SHA256 = "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e";
export const PROVISIONAL_SCOPE_VERSION = "OSUN_IFE_CENTRAL_OSOGBO_V1";
export const GRID3_SOURCE_VERSION = "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9";
export const PROVISIONAL_GEOMETRY_SHA256 = {
  state: "01e5ac085fb8696edd2ca58a3760a2fc35ef91f346001e35dba17ead8cfad725",
  ifeCentral: "340348fdfcdc221fc8a74a43a6062b4b69cba67f761790ce17d04c28f6db55f0",
  osogbo: "af43868efc6f84e8a3b004997f491c53dca8b9dba69f0caf559cae15b35ddb7c",
};

const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
};
const geometrySha256 = geometry => createHash("sha256").update(stable(geometry)).digest("hex");
const positions = geometry => {
  const output = [];
  const visit = value => {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") output.push(value);
    else value.forEach(visit);
  };
  visit(geometry.coordinates);
  return output;
};

export async function createProvisionalOsunSnapshot() {
  const [manifestRaw, statesRaw, lgasRaw] = await Promise.all([
    readFile(new URL("../../data/reference/nigeria/manifest.json", import.meta.url), "utf8"),
    readFile(new URL("../../data/reference/nigeria/grid3-nigeria-states.geojson", import.meta.url), "utf8"),
    readFile(new URL("../../data/reference/nigeria/grid3-nigeria-lgas.geojson", import.meta.url), "utf8"),
  ]);
  const sourceManifest = JSON.parse(manifestRaw);
  const statesCollection = JSON.parse(statesRaw);
  const lgasCollection = JSON.parse(lgasRaw);
  const find = (collection, id) => collection.features.find(feature =>
    String(feature.properties?.uniq_id ?? feature.properties?.FID ?? feature.properties?.OBJECTID ?? "") === id
  );
  const stateSource = find(statesCollection, "1156");
  const ifeSource = find(lgasCollection, "28583");
  const osogboSource = find(lgasCollection, "28654");
  if (!stateSource || !ifeSource || !osogboSource) throw new Error("Pinned Osun launch source features are missing.");

  const expectedHashes = PROVISIONAL_GEOMETRY_SHA256;
  const actualHashes = {
    state: geometrySha256(stateSource.geometry),
    ifeCentral: geometrySha256(ifeSource.geometry),
    osogbo: geometrySha256(osogboSource.geometry),
  };
  if (JSON.stringify(actualHashes) !== JSON.stringify(expectedHashes)) {
    throw new Error("Pinned Osun launch source geometries changed; refresh the provisional rollout evidence.");
  }

  const hashes = {
    states: sourceManifest.files.states.sha256,
    lgas: sourceManifest.files.lgas.sha256,
  };
  const sourceVersion = `${hashes.states}-${hashes.lgas}`;
  if (sourceVersion !== GRID3_SOURCE_VERSION) throw new Error("Pinned GRID3 source version changed.");
  const canonicalSnapshotKey = "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06";
  const canonicalStates = [{
    id: "osun-state", countryId: "country-ng", country: { code: "NG" },
    code: "NG-OS", name: "Osun",
    lgas: [
      { id: "ife-central", stateId: "osun-state", code: "NG030011", name: "Ife Central" },
      { id: "osogbo", stateId: "osun-state", code: "NG030030", name: "Osogbo" },
    ],
  }];
  const dataset = {
    id: "provisional-dataset",
    sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion,
    verificationStatus: "PENDING",
    verifiedAt: null,
    verificationReportSha256: null,
    manifest: {
      files: sourceManifest.files,
      provisionalOperational: {
        scopeVersion: PROVISIONAL_SCOPE_VERSION,
        crosswalkSha256: PROVISIONAL_CROSSWALK_SHA256,
        sourceVersion,
        canonicalSnapshotKey,
        canonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates }),
        stateCode: "NG-OS",
        lgaCodes: ["NG030011", "NG030030"],
      },
    },
  };
  const feature = (id, sourceFeatureId, sourceName, sourceCode, parentSourceCode, geometry, hash) => ({
    id, datasetId: dataset.id, level: id === "osun-source" ? "STATE" : "LGA",
    sourceFeatureId, sourceName, sourceCode, ...(parentSourceCode ? { parentSourceCode } : {}),
    geometry, geometrySha256: hash, validationStatus: "STRUCTURE_VALIDATED",
  });
  const features = [
    feature("osun-source", "1156", "Osun", "OS", null, stateSource.geometry, expectedHashes.state),
    feature("ife-source", "28583", "Ife Central", "30011", "OS", ifeSource.geometry, expectedHashes.ifeCentral),
    feature("osogbo-source", "28654", "Osogbo", "30030", "OS", osogboSource.geometry, expectedHashes.osogbo),
  ];
  const evidence = extra => ({
    provisionalOperational: true,
    provisionalCrosswalkSha256: PROVISIONAL_CROSSWALK_SHA256,
    provisionalScopeVersion: PROVISIONAL_SCOPE_VERSION,
    ...extra,
  });
  const stateMappings = [{
    id: "osun-map", datasetId: dataset.id, featureId: "osun-source", stateId: "osun-state",
    reviewStatus: "PENDING", canonicalSnapshotKey,
    mappingMethod: "PROVISIONAL_CROSSWALK_V1",
    evidence: evidence({ candidateBasis: "LEGACY_NORMALIZED_STATE_NAME_MATCH", canonicalSnapshotDigest: dataset.manifest.provisionalOperational.canonicalSnapshotDigest }),
  }];
  const lgaMappings = [
    { id: "ife-map", datasetId: dataset.id, featureId: "ife-source", stateId: "osun-state", lgaId: "ife-central", reviewStatus: "PENDING", canonicalSnapshotKey, mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence: evidence({ candidateBasis: "LEGACY_NORMALIZED_PARENT_AND_LGA_NAME_MATCH", spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME", reciprocalDifferentNameLead: false, intersectionOverUnion: 0.6550599966084658, sourceAreaCoverage: 0.7017872843549102, canonicalSnapshotDigest: dataset.manifest.provisionalOperational.canonicalSnapshotDigest }) },
    { id: "osogbo-map", datasetId: dataset.id, featureId: "osogbo-source", stateId: "osun-state", lgaId: "osogbo", reviewStatus: "PENDING", canonicalSnapshotKey, mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence: evidence({ candidateBasis: "LEGACY_NORMALIZED_PARENT_AND_LGA_NAME_MATCH", spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME", reciprocalDifferentNameLead: false, intersectionOverUnion: 0.5285557435665762, sourceAreaCoverage: 0.5722125743575498, canonicalSnapshotDigest: dataset.manifest.provisionalOperational.canonicalSnapshotDigest }) },
  ];
  return { dataset, features, stateMappings, lgaMappings, canonicalStates, expectedCanonicalSnapshotKey: canonicalSnapshotKey };
}

export function findInteriorPoint(geometry, excludeGeometries = []) {
  const points = positions(geometry);
  const minX = Math.min(...points.map(point => point[0]));
  const maxX = Math.max(...points.map(point => point[0]));
  const minY = Math.min(...points.map(point => point[1]));
  const maxY = Math.max(...points.map(point => point[1]));
  for (let y = 1; y < 50; y += 1) {
    for (let x = 1; x < 50; x += 1) {
      const point = [
        minX + (maxX - minX) * x / 50,
        minY + (maxY - minY) * y / 50,
      ];
      if (classifyPointInValidatedServiceZoneBoundary(geometry, point) === "inside" &&
          excludeGeometries.every(other => classifyPointInValidatedServiceZoneBoundary(other, point) === "outside")) return point;
    }
  }
  throw new Error("Could not find an interior point in the pinned test geometry.");
}

export function findStatePointOutsideLgas(stateGeometry, lgaGeometries) {
  const points = positions(stateGeometry);
  const minX = Math.min(...points.map(point => point[0]));
  const maxX = Math.max(...points.map(point => point[0]));
  const minY = Math.min(...points.map(point => point[1]));
  const maxY = Math.max(...points.map(point => point[1]));
  for (let y = 1; y < 80; y += 1) {
    for (let x = 1; x < 80; x += 1) {
      const point = [
        minX + (maxX - minX) * x / 80,
        minY + (maxY - minY) * y / 80,
      ];
      if (classifyPointInValidatedServiceZoneBoundary(stateGeometry, point) !== "inside") continue;
      if (lgaGeometries.every(geometry => classifyPointInValidatedServiceZoneBoundary(geometry, point) === "outside")) return point;
    }
  }
  throw new Error("Could not find a State interior point outside the two launch LGAs.");
}
