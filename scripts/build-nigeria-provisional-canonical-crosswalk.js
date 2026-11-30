import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  buildNigeriaProvisionalCanonicalCrosswalk,
  serializeNigeriaProvisionalCanonicalCrosswalk,
} from "../src/modules/geography/nigeria-provisional-canonical-crosswalk.js";

const root = process.cwd();
const directory = resolve(root, "data/reference/nigeria");
const outputDirectory = resolve(directory, "provisional");
const read = path => readFile(path, "utf8");
const sha256 = value => createHash("sha256").update(value).digest("hex");

async function main() {
  const [draftRaw, comparisonCsv, manifestRaw] = await Promise.all([
    read(resolve(directory, "grid3-crosswalk-candidate-draft.json")),
    read(resolve(directory, "adjudication/nigeria-candidate-adjudication-register-v2.csv")),
    read(resolve(directory, "adjudication/manifest-v2.json")),
  ]);
  const result = buildNigeriaProvisionalCanonicalCrosswalk({
    candidateDraft: JSON.parse(draftRaw),
    comparisonCsv,
    comparisonManifest: JSON.parse(manifestRaw),
  });
  const csv = serializeNigeriaProvisionalCanonicalCrosswalk(result.rows);
  const manifest = {
    artifact: "NIGERIA_GRID3_TO_CANONICAL_GEOGRAPHY_PROVISIONAL_CROSSWALK",
    schemaVersion: 1,
    snapshotDate: "2026-11-30",
    status: "PROVISIONAL_NOT_APPROVED",
    source: result.source,
    canonical: result.canonical,
    counts: result.counts,
    controls: {
      allMappingsPending: true,
      allMappingsApprovalEligible: false,
      operationalUseAllowed: false,
      canonicalDatabaseModified: false,
      sourceGeometryModified: false,
      serviceZonesModified: false,
      datasetAttested: false,
    },
    integrity: {
      algorithm: "SHA-256 over exact UTF-8 file content",
      provisionalCrosswalkCsv: sha256(csv),
      candidateDraftJson: sha256(draftRaw),
      comparisonRegisterCsv: result.source.comparisonRegisterSha256,
    },
  };
  await (await import("node:fs/promises")).mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    writeFile(resolve(outputDirectory, "grid3-to-canonical-provisional-crosswalk-v1.csv"), csv, "utf8"),
    writeFile(resolve(outputDirectory, "manifest-v1.json"), `${JSON.stringify(manifest, null, 2)}\\n`, "utf8"),
  ]);
  console.log(JSON.stringify({ outputDirectory, outcome: "PROVISIONAL_CROSSWALK_BUILT", counts: result.counts, controls: manifest.controls }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
