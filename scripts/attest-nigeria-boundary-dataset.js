import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { prisma } from "../src/db/prisma.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { prepareNigeriaBoundaryImport } from "../src/modules/geography/nigeria-boundary-import.js";
import {
  buildNigeriaBoundaryAttestationReport,
  nigeriaBoundaryAttestationReportDigest,
  nigeriaCanonicalGeographySnapshotDigest,
} from "../src/modules/geography/nigeria-boundary-attestation.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const args = new Map(process.argv.slice(2).filter(value => value.startsWith("--")).map(value => {
  const [key, ...rest] = value.slice(2).split("=");
  return [key, rest.join("=") || true];
}));
const approving = args.has("approve");
const reviewerUserId = args.get("reviewer-user-id");
const suppliedDigest = args.get("report-sha256");
const sha = value => createHash("sha256").update(value).digest("hex");

async function loadContext(client) {
  const [statesRaw, lgasRaw, manifestRaw] = await Promise.all([
    readFile(resolve(directory, "grid3-nigeria-states.geojson"), "utf8"),
    readFile(resolve(directory, "grid3-nigeria-lgas.geojson"), "utf8"),
    readFile(resolve(directory, "manifest.json"), "utf8"),
  ]);
  const manifest = JSON.parse(manifestRaw);
  const stateHash = sha(statesRaw);
  const lgaHash = sha(lgasRaw);
  if (stateHash !== manifest.files?.states?.sha256 || lgaHash !== manifest.files?.lgas?.sha256) {
    throw new Error("Downloaded GRID3 files do not match their manifest SHA-256 hashes.");
  }
  const sourceVersion = `${stateHash}-${lgaHash}`;
  const imported = prepareNigeriaBoundaryImport({ statesRaw, lgasRaw, manifest });
  const dataset = await client.administrativeBoundaryDataset.findUnique({
    where: { sourceKey_sourceVersion: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion } },
  });
  if (!dataset) throw new Error("The exact GRID3 dataset version has not been imported into the database.");
  const [features, stateMappings, lgaMappings, canonicalStates] = await Promise.all([
    client.administrativeBoundaryFeature.findMany({ where: { datasetId: dataset.id } }),
    client.administrativeBoundaryStateMapping.findMany({ where: { datasetId: dataset.id } }),
    client.administrativeBoundaryLgaMapping.findMany({ where: { datasetId: dataset.id } }),
    client.state.findMany({ where: { country: { code: "NG" } }, include: { lgas: true, country: { select: { code: true } } } }),
  ]);
  const canonicalLgas = canonicalStates.flatMap(state => state.lgas);
  const expectedCanonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const report = buildNigeriaBoundaryAttestationReport({
    dataset, features, sourceFeatures: imported.features, stateMappings, lgaMappings,
    canonicalStates, canonicalLgas, expectedCanonicalSnapshotKey,
  });
  return { dataset, report, digest: nigeriaBoundaryAttestationReportDigest(report) };
}

async function main() {
  const context = await loadContext(prisma);
  if (!approving) {
    console.log(JSON.stringify({ ...context.report, reportSha256: context.digest }, null, 2));
    if (context.report.outcome !== "READY_FOR_HUMAN_ATTESTATION") process.exitCode = 2;
    return;
  }
  if (!reviewerUserId || !suppliedDigest) {
    throw new Error("Approval requires --reviewer-user-id=<active-admin-id> and --report-sha256=<reviewed-report-hash>.");
  }
  if (suppliedDigest !== context.digest) {
    throw new Error("The supplied report SHA-256 does not match the current dataset and mapping snapshot. Regenerate and review the report.");
  }
  if (context.report.outcome !== "READY_FOR_HUMAN_ATTESTATION") {
    throw new Error("Dataset has verification findings and cannot be attested.");
  }
  if (context.dataset.verificationStatus !== "PENDING") {
    throw new Error("Only a PENDING dataset can be attested. Existing VERIFIED releases must first be invalidated by a source or mapping change.");
  }

  await prisma.$transaction(async tx => {
    const currentCanonicalStates = await tx.state.findMany({
      where: { country: { code: "NG" } },
      include: { lgas: true, country: { select: { code: true } } },
    });
    const currentCanonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({
      canonicalStates: currentCanonicalStates,
    });
    if (currentCanonicalSnapshotDigest !== context.report.canonicalSnapshotDigest) {
      throw new Error("Canonical Nigerian geography changed after report generation. Regenerate and review the report before attesting.");
    }
    const reviewer = await tx.user.findFirst({
      where: { id: reviewerUserId, role: "ADMIN", status: "ACTIVE" },
      select: { id: true },
    });
    if (!reviewer) throw new Error("The attestation reviewer must be an active ADMIN user.");
    const result = await tx.administrativeBoundaryDataset.updateMany({
      where: {
        id: context.dataset.id,
        sourceVersion: context.dataset.sourceVersion,
        verificationRevision: context.dataset.verificationRevision,
        verificationStatus: "PENDING",
      },
      data: {
        verificationStatus: "VERIFIED",
        verificationReportSha256: suppliedDigest,
        verificationCanonicalSnapshotDigest: context.report.canonicalSnapshotDigest,
        verifiedAt: new Date(),
        verifiedByUserId: reviewer.id,
        verificationRevision: { increment: 1 },
      },
    });
    if (result.count !== 1) {
      throw new Error("The dataset or its mappings changed after report generation. Regenerate and review the report before attesting.");
    }
  }, { isolationLevel: "Serializable", timeout: 15000 });
  console.log(`Dataset ${context.dataset.sourceVersion} attested as VERIFIED by active administrator ${reviewerUserId}.`);
}

main()
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
