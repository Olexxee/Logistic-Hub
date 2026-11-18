import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { prisma } from "../src/db/prisma.js";
import { buildNigeriaBoundaryIntegrityReport } from "../src/modules/geography/nigeria-boundary-integrity.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const manifest = JSON.parse(await readFile(resolve(directory, "manifest.json"), "utf8"));
const sourceVersion = `${manifest.files.states.sha256}-${manifest.files.lgas.sha256}`;
const dataset = await prisma.administrativeBoundaryDataset.findUnique({
  where: {
    sourceKey_sourceVersion: {
      sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      sourceVersion,
    },
  },
});
const features = dataset
  ? await prisma.administrativeBoundaryFeature.findMany({
      where: { datasetId: dataset.id },
      orderBy: [{ level: "asc" }, { sourceFeatureId: "asc" }],
    })
  : [];
const report = buildNigeriaBoundaryIntegrityReport({ dataset, features });
console.log(JSON.stringify(report, null, 2));
await prisma.$disconnect();
if (report.outcome !== "VERIFIED") process.exitCode = 1;
