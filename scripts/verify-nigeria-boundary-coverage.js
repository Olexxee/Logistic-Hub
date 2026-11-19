import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { prisma } from "../src/db/prisma.js";
import { buildNigeriaBoundaryCoverageReport } from "../src/modules/geography/nigeria-boundary-coverage.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const manifest = JSON.parse(await readFile(resolve(directory, "manifest.json"), "utf8"));
const sourceVersion = `${manifest.files.states.sha256}-${manifest.files.lgas.sha256}`;
const dataset = await prisma.administrativeBoundaryDataset.findUnique({
  where: { sourceKey_sourceVersion: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion } },
});
const features = dataset ? await prisma.administrativeBoundaryFeature.findMany({
  where: { datasetId: dataset.id }, orderBy: [{ level: "asc" }, { sourceFeatureId: "asc" }],
}) : [];
const report = buildNigeriaBoundaryCoverageReport({ dataset, features });

if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`LGA coverage diagnostic: ${report.outcome}`);
  console.log(`Dataset: ${report.dataset?.sourceVersion?.slice(0, 12) ?? "not found"}`);
  console.log(`States: ${report.counts.states} · LGAs: ${report.counts.lgas}`);
  console.log(`Interior-overlap pairs: ${report.counts.overlapPairs}`);
  console.log(`States sampled: ${report.counts.sampledStates} · unverified: ${report.counts.unverifiedStates}`);
  console.log(`Uncovered sample points (gap candidates): ${report.counts.gapCandidateSamples}`);
  console.log("Gap sampling is diagnostic only; it does not certify gap-free coverage.");
  if (report.findings.length) console.log(JSON.stringify(report.findings.slice(0, 10), null, 2));
}
await prisma.$disconnect();
if (report.outcome === "FAILED" || report.counts.unverifiedStates > 0 || report.counts.invalidStates > 0) process.exitCode = 1;
