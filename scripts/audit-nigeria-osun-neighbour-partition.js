import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { buildOsunNeighbourPartitionAudit } from "../src/modules/geography/nigeria-lga-spatial-overlay.js";

const root = process.cwd();
const paths = {
  grid3Manifest: "data/reference/nigeria/manifest.json",
  grid3Lgas: "data/reference/nigeria/grid3-nigeria-lgas.geojson",
  grid3States: "data/reference/nigeria/grid3-nigeria-states.geojson",
  ochaManifest: "data/reference/nigeria/ocha-cod-ab/manifest.json",
  ochaLgas: "data/reference/nigeria/ocha-cod-ab/ocha-nigeria-lgas.geojson",
  ochaStates: "data/reference/nigeria/ocha-cod-ab/ocha-nigeria-states.geojson",
};
const read = async path => JSON.parse(await readFile(resolve(root, path), "utf8"));
const sha = async path => createHash("sha256").update(await readFile(resolve(root, path))).digest("hex");
const [gridManifest, grid3, grid3States, ochaManifest, ocha, ochaStates] = await Promise.all([
  read(paths.grid3Manifest), read(paths.grid3Lgas), read(paths.grid3States),
  read(paths.ochaManifest), read(paths.ochaLgas), read(paths.ochaStates),
]);
const actual = {
  grid3Lgas: await sha(paths.grid3Lgas),
  grid3States: await sha(paths.grid3States),
  ochaLgas: await sha(paths.ochaLgas),
  ochaStates: await sha(paths.ochaStates),
};
const expected = {
  grid3Lgas: gridManifest.files?.lgas?.sha256,
  grid3States: gridManifest.files?.states?.sha256,
  ochaLgas: ochaManifest.files?.lgas?.sha256,
  ochaStates: ochaManifest.files?.states?.sha256,
};
for (const key of Object.keys(expected)) {
  if (!expected[key] || expected[key] !== actual[key]) {
    throw new Error(`${key} SHA-256 mismatch: manifest=${expected[key]} actual=${actual[key]}`);
  }
}
const report = buildOsunNeighbourPartitionAudit({ grid3, ocha, grid3States, ochaStates });
report.provenance = {
  grid3: { manifestPath: paths.grid3Manifest, lgaSha256: actual.grid3Lgas, stateSha256: actual.grid3States },
  ocha: {
    manifestPath: paths.ochaManifest,
    lgaSha256: actual.ochaLgas,
    stateSha256: actual.ochaStates,
    historicalAcquisitionManifestPresent: ochaManifest.repositoryIntegrity?.historicalAcquisitionManifestPresent === true,
  },
};
const output = resolve(process.argv.find(arg => arg.startsWith("--output="))?.slice(9) ?? "/tmp/nigeria-osun-neighbour-partition-audit.json");
await writeFile(output, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify({
  output,
  outcome: report.outcome,
  counts: report.counts,
  sourcePartitions: report.sourcePartitions,
  strongestOtherNameAllocationLeads: report.strongestOtherNameAllocationLeads,
  provenance: report.provenance,
  safety: report.safety,
}, null, 2));
