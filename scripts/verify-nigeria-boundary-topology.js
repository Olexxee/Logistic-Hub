import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { prisma } from "../src/db/prisma.js";
import { buildNigeriaBoundaryTopologyReport } from "../src/modules/geography/nigeria-boundary-topology.js";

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
const report = buildNigeriaBoundaryTopologyReport({ dataset, features });

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const { counts } = report;
  console.log(`Topology: ${report.outcome}`);
  console.log(`Features: ${counts.valid}/${counts.total} valid · ${counts.invalid} invalid · ${counts.unverified} unverified`);
  if (report.findings.length) {
    console.log("Action required:");
    for (const finding of report.findings) {
      const feature = finding.sourceName
        ? `${finding.level} ${finding.sourceName} (${finding.sourceFeatureId})`
        : finding.code;
      console.log(`- ${feature}: ${finding.message ?? finding.code}`);
    }
  } else {
    console.log("No findings.");
  }
  console.log("Full report: rerun with --json");
}

await prisma.$disconnect();
if (report.outcome !== "VERIFIED") process.exitCode = 1;
