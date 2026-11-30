import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sha256NormalizedTextLineEndings } from "../src/modules/geography/grid3-source-integrity.js";
import { buildNigeriaCrosswalkAdjudicationRegister } from "../src/modules/geography/nigeria-crosswalk-candidate-materializer.js";

const root = process.cwd();
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const grid3Dir = resolve(root, option("grid3-dir") ?? "data/reference/nigeria");
const ochaDir = resolve(root, option("ocha-dir") ?? "data/reference/nigeria/ocha-cod-ab");
const candidatePath = resolve(root, option("candidate-draft") ?? "data/reference/nigeria/grid3-crosswalk-candidate-draft.json");
const spatialAuditPath = resolve(root, option("spatial-audit") ?? "data/reference/nigeria/nigeria-lga-spatial-overlay-audit.json");
const outputPath = resolve(root, option("output") ?? "data/reference/nigeria/nigeria-crosswalk-adjudication-register.json");
const sha256 = value => createHash("sha256").update(value).digest("hex");
const parse = (bytes, label) => {
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error(`${label}: invalid JSON.`); }
};
const read = path => readFile(path);
const featureCollection = (bytes, label) => {
  const value = parse(bytes, label);
  if (value.type !== "FeatureCollection" || !Array.isArray(value.features)) {
    throw new Error(`${label}: expected a GeoJSON FeatureCollection.`);
  }
  return value.features;
};

async function main() {
  const [grid3ManifestBytes, ochaManifestBytes, candidateBytes, spatialAuditBytes] = await Promise.all([
    read(resolve(grid3Dir, "manifest.json")),
    read(resolve(ochaDir, "manifest.json")),
    read(candidatePath),
    read(spatialAuditPath),
  ]);
  const grid3Manifest = parse(grid3ManifestBytes, "GRID3 manifest");
  const ochaManifest = parse(ochaManifestBytes, "OCHA manifest");
  const candidateDraft = parse(candidateBytes, "GRID3 candidate draft");
  const spatialAudit = parse(spatialAuditBytes, "GRID3/OCHA spatial audit");

  const [grid3StateBytes, grid3LgaBytes, ochaStateBytes, ochaLgaBytes] = await Promise.all([
    read(resolve(grid3Dir, grid3Manifest.files?.states?.filename ?? "grid3-nigeria-states.geojson")),
    read(resolve(grid3Dir, grid3Manifest.files?.lgas?.filename ?? "grid3-nigeria-lgas.geojson")),
    read(resolve(ochaDir, ochaManifest.files?.states?.filename ?? "ocha-nigeria-states.geojson")),
    read(resolve(ochaDir, ochaManifest.files?.lgas?.filename ?? "ocha-nigeria-lgas.geojson")),
  ]);
  const hashes = {
    grid3: {
      states: sha256NormalizedTextLineEndings(grid3StateBytes),
      lgas: sha256NormalizedTextLineEndings(grid3LgaBytes),
    },
    ocha: { states: sha256(ochaStateBytes), lgas: sha256(ochaLgaBytes) },
  };
  if (spatialAudit.reportType === "NIGERIA_GRID3_OCHA_LGA_POLYGON_OVERLAY_AUDIT") {
    if (sha256NormalizedTextLineEndings(grid3ManifestBytes) !== spatialAudit.provenance?.grid3?.manifestSha256 ||
        sha256NormalizedTextLineEndings(ochaManifestBytes) !== spatialAudit.provenance?.ocha?.manifestSha256 ||
        hashes.grid3.lgas !== spatialAudit.provenance?.grid3?.dataSha256 ||
        hashes.ocha.lgas !== spatialAudit.provenance?.ocha?.dataSha256) {
      throw new Error("Local source manifests or GeoJSON do not match the pinned spatial-overlay audit provenance.");
    }
  }
  for (const level of ["states", "lgas"]) {
    if (hashes.grid3[level] !== grid3Manifest.files?.[level]?.sha256) {
      throw new Error(`GRID3 ${level} artifact does not match its manifest SHA-256.`);
    }
    if (hashes.ocha[level] !== ochaManifest.files?.[level]?.sha256) {
      throw new Error(`OCHA ${level} artifact does not match its manifest SHA-256.`);
    }
  }

  const register = buildNigeriaCrosswalkAdjudicationRegister({
    grid3States: featureCollection(grid3StateBytes, "GRID3 States"),
    grid3Lgas: featureCollection(grid3LgaBytes, "GRID3 LGAs"),
    ochaStates: featureCollection(ochaStateBytes, "OCHA States"),
    ochaLgas: featureCollection(ochaLgaBytes, "OCHA LGAs"),
    candidateDraft,
    spatialAudit,
    spatialAuditSha256: sha256(spatialAuditBytes),
  });
  register.generatedAt = new Date().toISOString();
  register.sourceArtifacts = {
    grid3Manifest: {
      dataset: grid3Manifest.dataset ?? null,
      retrievedAt: grid3Manifest.retrievedAt ?? null,
      hashes: hashes.grid3,
    },
    ochaManifest: {
      dataset: ochaManifest.dataset ?? null,
      retrievedAt: ochaManifest.retrievedAt ?? null,
      sourceLayerVersion: ochaManifest.sourceLayerVersion ?? null,
      hashes: hashes.ocha,
    },
  };
  await writeFile(outputPath, `${JSON.stringify(register, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    outputPath,
    outcome: register.outcome,
    counts: register.counts,
    validation: register.validation.outcome,
    findings: register.validation.counts.findings,
    safety: register.safety,
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
