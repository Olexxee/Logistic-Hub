import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { prisma } from "../src/db/prisma.js";
import { buildNigeriaBoundaryHierarchyReport } from "../src/modules/geography/nigeria-boundary-hierarchy.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const manifest = JSON.parse(await readFile(resolve(directory, "manifest.json"), "utf8"));
const sourceVersion = `${manifest.files.states.sha256}-${manifest.files.lgas.sha256}`;
const dataset = await prisma.administrativeBoundaryDataset.findUnique({
  where: { sourceKey_sourceVersion: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion } },
});
const features = dataset
  ? await prisma.administrativeBoundaryFeature.findMany({
      where: { datasetId: dataset.id },
      orderBy: [{ level: "asc" }, { sourceFeatureId: "asc" }],
    })
  : [];
const report = buildNigeriaBoundaryHierarchyReport({ dataset, features });

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const { counts } = report;
  console.log(`Hierarchy: ${report.outcome}`);
  console.log(`Dataset: ${report.dataset?.sourceVersion?.slice(0, 12) ?? "not found"}`);
  console.log(`Features: ${counts.valid}/${counts.lgas} valid · ${counts.invalid} invalid · ${counts.unverified} unverified`);
  console.log(`States: ${counts.states} · LGAs: ${counts.lgas}`);
  console.log(`Parent-boundary contact features: ${counts.boundaryContactFeatures}`);
  console.log(`Findings: ${report.findings.length}`);
  if (report.findings.length) {
    console.log("Action required (up to 10):");
    for (const finding of report.findings.slice(0, 10)) {
      const feature = finding.sourceName
        ? `LGA ${finding.sourceName} (${finding.sourceFeatureId})`
        : finding.code;
      console.log(`- ${feature}: ${finding.message ?? finding.code}`);
    }
    if (report.findings.length > 10) console.log(`- ${report.findings.length - 10} more; use --json for the full report.`);
  } else {
    console.log("No findings.");
  }
}

await prisma.$disconnect();
if (report.outcome !== "VERIFIED") process.exitCode = 1;
