import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { prisma } from "../src/db/prisma.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { buildNigeriaBoundaryIdentityMappingReport } from "../src/modules/geography/nigeria-boundary-identity-mapping.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const stateCode = process.argv.find(value => value.startsWith("--state-code="))?.slice("--state-code=".length);
const manifest = JSON.parse(await readFile(resolve(directory, "manifest.json"), "utf8"));
const sourceVersion = `${manifest.files.states.sha256}-${manifest.files.lgas.sha256}`;
const dataset = await prisma.administrativeBoundaryDataset.findUnique({
  where: { sourceKey_sourceVersion: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion } },
});
const [features, stateMappings, lgaMappings, states] = dataset ? await Promise.all([
  prisma.administrativeBoundaryFeature.findMany({ where: { datasetId: dataset.id }, orderBy: [{ level: "asc" }, { sourceFeatureId: "asc" }] }),
  prisma.administrativeBoundaryStateMapping.findMany({ where: { datasetId: dataset.id }, include: { feature: true, state: true } }),
  prisma.administrativeBoundaryLgaMapping.findMany({ where: { datasetId: dataset.id }, include: { feature: true, lga: true } }),
  prisma.state.findMany({ where: { country: { code: "NG" } }, include: { lgas: true } }),
]) : [[], [], [], []];
const canonicalLgas = states.flatMap((state) => state.lgas);
const report = buildNigeriaBoundaryIdentityMappingReport({
  dataset, features, stateMappings, lgaMappings, canonicalStates: states, canonicalLgas,
  expectedCanonicalSnapshotKey: `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`,
  expectedCanonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: states }),
  ...(stateCode ? { stateCode } : {}),
});
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`Identity mapping: ${report.outcome}`);
  if (stateCode) console.log(`National dataset: ${report.nationalDatasetOutcome}`);
  console.log(`Dataset: ${report.dataset?.sourceVersion?.slice(0, 12) ?? "not found"}`);
  console.log(`State mappings: ${report.counts.approvedStateMappings ?? 0}/${report.counts.stateFeatures ?? 0} approved`);
  console.log(`LGA mappings: ${report.counts.approvedLgaMappings ?? 0}/${report.counts.lgaFeatures ?? 0} approved`);
  console.log(`Findings: ${report.findings.length}`);
  console.log(`Geometry issues: ${report.geometryIssues?.length ?? 0}`);
  console.log(`Spatial review leads: ${report.spatialReviewIssues?.length ?? 0}`);
  if (stateCode) console.log(`National integrity findings: ${report.nationalIntegrityFindings?.length ?? 0}`);
  for (const finding of report.findings.slice(0, 10)) console.log(`- ${finding.code}: ${finding.featureId ?? finding.mappingId ?? ""}`);
  if (report.findings.length > 10) console.log(`- ${report.findings.length - 10} more; use --json for the full report.`);
}
await prisma.$disconnect();
if (report.outcome !== "VERIFIED" && report.outcome !== "OSUN_SCOPE_VERIFIED") process.exitCode = 1;
