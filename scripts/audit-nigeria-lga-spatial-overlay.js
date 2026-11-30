import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { buildNigeriaLgaSpatialOverlay } from "../src/modules/geography/nigeria-lga-spatial-overlay.js";

const root=process.cwd();
const read=async path=>JSON.parse(await readFile(resolve(root,path),"utf8"));
const sha=async path=>createHash("sha256").update(await readFile(resolve(root,path))).digest("hex");
const paths={
  grid3Manifest:"data/reference/nigeria/manifest.json",
  grid3Lgas:"data/reference/nigeria/grid3-nigeria-lgas.geojson",
  ochaManifest:"data/reference/nigeria/ocha-cod-ab/manifest.json",
  ochaLgas:"data/reference/nigeria/ocha-cod-ab/ocha-nigeria-lgas.geojson",
};
const [gridManifest,grid3,ochaManifest,ocha]=await Promise.all([
  read(paths.grid3Manifest),read(paths.grid3Lgas),read(paths.ochaManifest),read(paths.ochaLgas),
]);
const hashes={grid3Lgas:await sha(paths.grid3Lgas),ochaLgas:await sha(paths.ochaLgas)};
const expected={grid3Lgas:gridManifest.files?.lgas?.sha256, ochaLgas:ochaManifest.files?.lgas?.sha256};
for(const key of Object.keys(expected)) if(!expected[key] || hashes[key]!==expected[key]) {
  throw new Error(key+" SHA-256 mismatch: manifest="+expected[key]+" actual="+hashes[key]);
}
const report=buildNigeriaLgaSpatialOverlay({grid3,ocha});
report.provenance={
  grid3:{manifestPath:paths.grid3Manifest,manifestSha256:await sha(paths.grid3Manifest),dataPath:paths.grid3Lgas,dataSha256:hashes.grid3Lgas},
  ocha:{manifestPath:paths.ochaManifest,manifestSha256:await sha(paths.ochaManifest),dataPath:paths.ochaLgas,dataSha256:hashes.ochaLgas,
    historicalAcquisitionManifestPresent:ochaManifest.repositoryIntegrity?.historicalAcquisitionManifestPresent===true},
};
const output=resolve(process.argv.find(arg=>arg.startsWith("--output="))?.slice(9)??"/tmp/nigeria-lga-spatial-overlay-audit.json");
await writeFile(output,JSON.stringify(report,null,2)+"\n","utf8");
console.log(JSON.stringify({output,outcome:report.outcome,counts:report.counts,provenance:report.provenance,safety:report.safety},null,2));
