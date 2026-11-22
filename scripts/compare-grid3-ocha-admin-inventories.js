import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sha256NormalizedTextLineEndings } from "../src/modules/geography/grid3-source-integrity.js";
import { compareGrid3OchaInventories } from "../src/modules/geography/grid3-ocha-inventory-comparison.js";

const root = process.cwd();
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const grid3Dir = resolve(root, option("grid3-dir") ?? "data/reference/nigeria");
const ochaDir = resolve(root, option("ocha-dir") ?? "data/reference/nigeria/ocha-cod-ab");
const outputPath = resolve(root, option("output") ?? "data/reference/nigeria/grid3-ocha-inventory-comparison.json");
const sha256 = value => createHash("sha256").update(value).digest("hex");
const readBytes = path => readFile(path);
const parse = (bytes, label) => {
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error(`${label}: invalid JSON.`); }
};
const parseFeatureCollection = (bytes, label) => {
  const collection = parse(bytes, label);
  if (collection.type !== "FeatureCollection" || !Array.isArray(collection.features)) {
    throw new Error(`${label}: expected a GeoJSON FeatureCollection.`);
  }
  return collection.features;
};

async function main() {
  const [grid3ManifestBytes, ochaManifestBytes] = await Promise.all([
    readBytes(resolve(grid3Dir, "manifest.json")),
    readBytes(resolve(ochaDir, "manifest.json")),
  ]);
  const grid3Manifest = parse(grid3ManifestBytes, "GRID3 manifest");
  const ochaManifest = parse(ochaManifestBytes, "OCHA manifest");

  const grid3StateBytes = await readBytes(resolve(grid3Dir, grid3Manifest.files?.states?.filename ?? "grid3-nigeria-states.geojson"));
  const grid3LgaBytes = await readBytes(resolve(grid3Dir, grid3Manifest.files?.lgas?.filename ?? "grid3-nigeria-lgas.geojson"));
  const ochaStateBytes = await readBytes(resolve(ochaDir, ochaManifest.files?.states?.filename ?? "ocha-nigeria-states.geojson"));
  const ochaLgaBytes = await readBytes(resolve(ochaDir, ochaManifest.files?.lgas?.filename ?? "ocha-nigeria-lgas.geojson"));

  const grid3Hashes = {
    states: sha256NormalizedTextLineEndings(grid3StateBytes),
    lgas: sha256NormalizedTextLineEndings(grid3LgaBytes),
  };
  const ochaHashes = {
    states: sha256(ochaStateBytes),
    lgas: sha256(ochaLgaBytes),
  };
  for (const level of ["states", "lgas"]) {
    if (grid3Hashes[level] !== grid3Manifest.files?.[level]?.sha256) {
      throw new Error(`GRID3 ${level} artifact does not match its manifest SHA-256.`);
    }
    if (ochaHashes[level] !== ochaManifest.files?.[level]?.sha256) {
      throw new Error(`OCHA ${level} artifact does not match its manifest SHA-256.`);
    }
  }

  const grid3States = parseFeatureCollection(grid3StateBytes, "GRID3 States");
  const grid3Lgas = parseFeatureCollection(grid3LgaBytes, "GRID3 LGAs");
  const ochaStates = parseFeatureCollection(ochaStateBytes, "OCHA States");
  const ochaLgas = parseFeatureCollection(ochaLgaBytes, "OCHA LGAs");
  const expectedCounts = [
    ["GRID3 States", grid3States, 37],
    ["GRID3 LGAs", grid3Lgas, 774],
    ["OCHA States", ochaStates, 37],
    ["OCHA LGAs", ochaLgas, 774],
  ];
  for (const [label, features, expected] of expectedCounts) {
    if (!Array.isArray(features) || features.length !== expected) {
      throw new Error(`${label}: expected ${expected} features; received ${features?.length ?? "invalid"}.`);
    }
  }

  const report = compareGrid3OchaInventories({
    grid3States,
    grid3Lgas,
    ochaStates,
    ochaLgas,
    grid3StateObjectIdField: "uniq_id",
    grid3LgaObjectIdField: "uniq_id",
    ochaStateObjectIdField: ochaManifest.layerMetadata?.states?.objectIdField,
    ochaLgaObjectIdField: ochaManifest.layerMetadata?.lgas?.objectIdField,
  });
  report.sources = {
    grid3: {
      dataset: grid3Manifest.dataset ?? null,
      retrievedAt: grid3Manifest.retrievedAt ?? null,
      hashes: grid3Hashes,
    },
    ocha: {
      dataset: ochaManifest.dataset ?? null,
      retrievedAt: ochaManifest.retrievedAt ?? null,
      sourceLayerVersion: ochaManifest.sourceLayerVersion ?? null,
      hashes: ochaHashes,
    },
  };
  report.generatedAt = new Date().toISOString();
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    outputPath,
    outcome: report.outcome,
    counts: report.counts,
    geometryCompared: report.geometryCompared,
    identityVerified: report.identityVerified,
  }, null, 2));
  if (report.outcome === "REVIEW_REQUIRED") process.exitCode = 2;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
