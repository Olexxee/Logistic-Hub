import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { writeOperationalAuditEvent } from "../src/shared/audit/operational-audit.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import { parseNigeriaCrosswalkCsv } from "../src/modules/geography/nigeria-provisional-canonical-crosswalk.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";

const prisma = new PrismaClient();
const directory = resolve(process.cwd(), "data/reference/nigeria/provisional");
const CROSSWALK_SHA256 = "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e";
const SCOPE_VERSION = "OSUN_IFE_CENTRAL_OSOGBO_V1";
const EXPECTED = [
  { level: "STATE", sourceFeatureId: "1156", sourceCode: "OS", sourceName: "Osun", canonicalCode: "NG-OS", geometrySha256: "01e5ac085fb8696edd2ca58a3760a2fc35ef91f346001e35dba17ead8cfad725" },
  { level: "LGA", sourceFeatureId: "28583", sourceCode: "30011", sourceName: "Ife Central", canonicalCode: "NG030011", geometrySha256: "340348fdfcdc221fc8a74a43a6062b4b69cba67f761790ce17d04c28f6db55f0", spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME" },
  { level: "LGA", sourceFeatureId: "28654", sourceCode: "30030", sourceName: "Osogbo", canonicalCode: "NG030030", geometrySha256: "af43868efc6f84e8a3b004997f491c53dca8b9dba69f0caf559cae15b35ddb7c", spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME" },
];
const args = new Set(process.argv.slice(2));
const actorArg = process.argv.find(value => value.startsWith("--actor-user-id="));
const actorUserId = actorArg?.slice("--actor-user-id=".length);
const apply = args.has("--apply");
const confirmProduction = args.has("--confirm-production");
const sha = value => createHash("sha256").update(value).digest("hex");
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
function isProductionTarget() {
  try {
    const host = new URL(process.env.DATABASE_URL).hostname.toLowerCase();
    return process.env.NODE_ENV === "production" || host.includes("render.com") || host.includes("neon.tech");
  } catch {
    return process.env.NODE_ENV === "production";
  }
}

async function main() {
  const [csv, manifestRaw] = await Promise.all([
    readFile(resolve(directory, "grid3-to-canonical-provisional-crosswalk-v1.csv"), "utf8"),
    readFile(resolve(directory, "manifest-v1.json"), "utf8"),
  ]);
  const manifest = JSON.parse(manifestRaw);
  const actualHash = sha(csv);
  if (actualHash !== CROSSWALK_SHA256 || actualHash !== manifest.integrity?.provisionalCrosswalkCsv) {
    throw new Error("The provisional crosswalk does not match its pinned SHA-256.");
  }
  const sourceVersion = manifest.source?.sourceVersion;
  if (!sourceVersion || manifest.source?.sourceKey !== "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES") {
    throw new Error("The provisional crosswalk source identity is invalid.");
  }
  const crosswalkRows = parseNigeriaCrosswalkCsv(csv);
  const selected = EXPECTED.map(expected => {
    const row = crosswalkRows.find(item => item.level === expected.level && item.source_feature_id === expected.sourceFeatureId);
    if (!row || row.source_code !== expected.sourceCode || row.source_name !== expected.sourceName || row.canonical_code !== expected.canonicalCode) {
      throw new Error(`Crosswalk identity mismatch for ${expected.level} ${expected.sourceName}.`);
    }
    if (expected.level === "LGA" &&
        (row.spatial_review_priority !== expected.spatialReviewPriority || row.reciprocal_different_name_lead !== "false")) {
      throw new Error(`The ${expected.sourceName} candidate is no longer eligible for the limited provisional launch scope.`);
    }
    return { ...expected, row };
  });

  const dataset = await prisma.administrativeBoundaryDataset.findUnique({
    where: { sourceKey_sourceVersion: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion } },
  });
  if (!dataset) throw new Error("The exact pinned GRID3 source release must be imported before provisional mapping.");
  if (dataset.verificationStatus !== "PENDING" || dataset.verifiedAt || dataset.verificationReportSha256) {
    throw new Error("Only an unattested PENDING GRID3 dataset can receive provisional launch mappings.");
  }
  const [features, canonicalStates] = await Promise.all([
    prisma.administrativeBoundaryFeature.findMany({
      where: { datasetId: dataset.id, sourceFeatureId: { in: EXPECTED.map(row => row.sourceFeatureId) } },
    }),
    prisma.state.findMany({
      where: { country: { code: "NG" } },
      include: { country: { select: { code: true } }, lgas: true },
      orderBy: { id: "asc" },
    }),
  ]);
  const featureBySourceId = new Map(features.map(row => [row.sourceFeatureId, row]));
  if (features.length !== 3 || featureBySourceId.size !== 3) {
    throw new Error("Expected exactly the three scoped Osun source features in the imported dataset.");
  }
  for (const expected of EXPECTED) {
    const feature = featureBySourceId.get(expected.sourceFeatureId);
    if (!feature || feature.level !== expected.level || feature.sourceCode !== expected.sourceCode ||
        feature.sourceName !== expected.sourceName || feature.validationStatus !== "STRUCTURE_VALIDATED" ||
        feature.geometrySha256 !== expected.geometrySha256 || sha(stable(feature.geometry)) !== feature.geometrySha256) {
      throw new Error(`Imported source feature failed identity/geometry integrity checks: ${expected.sourceName}.`);
    }
  }
  const canonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  const canonicalState = canonicalStates.find(row => row.code === "NG-OS");
  if (!canonicalState) throw new Error("Canonical Osun State is missing.");
  const targets = EXPECTED.filter(row => row.level === "LGA").map(expected => {
    const lga = canonicalState.lgas.find(row => row.code === expected.canonicalCode);
    if (!lga || lga.stateId !== canonicalState.id || lga.name !== expected.sourceName) {
      throw new Error(`Canonical LGA target mismatch for ${expected.sourceName}.`);
    }
    return { expected, lga };
  });
  const featureByLevel = new Map(EXPECTED.map(row => [row.sourceFeatureId, { ...row, feature: featureBySourceId.get(row.sourceFeatureId) }]));

  const existingState = await prisma.administrativeBoundaryStateMapping.findMany({ where: { datasetId: dataset.id } });
  const existingLga = await prisma.administrativeBoundaryLgaMapping.findMany({ where: { datasetId: dataset.id } });
  const existingByFeature = new Map([...existingState, ...existingLga].map(row => [row.featureId, row]));
  for (const row of EXPECTED) {
    const existing = existingByFeature.get(featureBySourceId.get(row.sourceFeatureId).id);
    if (existing && existing.reviewStatus !== "PENDING") {
      throw new Error(`Refusing to overwrite a reviewed mapping for ${row.sourceName}.`);
    }
    if (existing && existing.mappingMethod !== "PROVISIONAL_CROSSWALK_V1") {
      throw new Error(`Refusing to replace a pre-existing non-provisional mapping for ${row.sourceName}.`);
    }
  }

  const expectedStateFeatureId = featureBySourceId.get("1156").id;
  const expectedLgaFeatureIds = ["28583", "28654"].map(id => featureBySourceId.get(id).id);
  const priorStateMapping = existingState.find(row => row.featureId === expectedStateFeatureId);
  const priorLgaMappings = expectedLgaFeatureIds.map(featureId => existingLga.find(row => row.featureId === featureId));
  const alreadyApplied = Boolean(
    priorStateMapping?.reviewStatus === "PENDING" &&
    priorStateMapping?.mappingMethod === "PROVISIONAL_CROSSWALK_V1" &&
    priorStateMapping?.stateId === canonicalState.id &&
    priorStateMapping?.evidence?.provisionalCrosswalkSha256 === CROSSWALK_SHA256 &&
    priorStateMapping?.evidence?.provisionalScopeVersion === SCOPE_VERSION &&
    priorLgaMappings.every((row, index) =>
      row?.reviewStatus === "PENDING" &&
      row?.mappingMethod === "PROVISIONAL_CROSSWALK_V1" &&
      row?.stateId === canonicalState.id &&
      row?.lgaId === targets[index].lga.id &&
      row?.evidence?.provisionalCrosswalkSha256 === CROSSWALK_SHA256 &&
      row?.evidence?.provisionalScopeVersion === SCOPE_VERSION
    ) &&
    dataset.manifest?.provisionalOperational?.scopeVersion === SCOPE_VERSION &&
    dataset.manifest?.provisionalOperational?.crosswalkSha256 === CROSSWALK_SHA256 &&
    dataset.manifest?.provisionalOperational?.canonicalSnapshotDigest === canonicalSnapshotDigest
  );

  const operationalScope = {
    scopeVersion: SCOPE_VERSION,
    crosswalkSha256: CROSSWALK_SHA256,
    sourceVersion,
    canonicalSnapshotKey,
    canonicalSnapshotDigest,
    stateCode: "NG-OS",
    lgaCodes: ["NG030011", "NG030030"],
  };
  const plan = {
    mode: apply ? "APPLY" : "DRY_RUN",
    datasetId: dataset.id,
    datasetVersion: dataset.sourceVersion,
    canonicalSnapshotKey,
    canonicalSnapshotDigest,
    scope: operationalScope,
    alreadyApplied,
    mappings: [
      { level: "STATE", source: "Osun", canonical: "NG-OS", reviewStatus: "PENDING" },
      ...targets.map(({ expected, lga }) => ({
        level: "LGA", source: expected.sourceName, canonical: lga.code,
        reviewStatus: "PENDING", spatialReviewPriority: expected.spatialReviewPriority,
      })),
    ],
    databaseMutationPerformed: false,
  };
  console.log(JSON.stringify(plan, null, 2));
  if (!apply) {
    console.log("Dry run only. Use --apply --confirm-production --actor-user-id=<active-admin-id> to persist the three provisional mappings.");
    return;
  }
  if (alreadyApplied) {
    console.log("The exact scoped provisional mappings are already applied; no database mutation performed.");
    return;
  }
  if (!confirmProduction && isProductionTarget()) {
    throw new Error("Production database detected. Explicit --confirm-production is required.");
  }
  if (!actorUserId) throw new Error("Apply requires --actor-user-id=<active-admin-id> for operational audit attribution.");

  await prisma.$transaction(async tx => {
    const actor = await tx.user.findFirst({
      where: { id: actorUserId, role: "ADMIN", status: "ACTIVE" },
      select: { id: true },
    });
    if (!actor) throw new Error("The mapping actor must be an active ADMIN user.");
    const currentStates = await tx.state.findMany({
      where: { country: { code: "NG" } },
      include: { country: { select: { code: true } }, lgas: true },
      orderBy: { id: "asc" },
    });
    const currentDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: currentStates });
    if (currentDigest !== canonicalSnapshotDigest) throw new Error("Canonical Nigerian geography changed after dry-run. Rebuild and review the plan.");

    const stateFeature = featureBySourceId.get("1156");
    const stateEvidence = {
      provisionalOperational: true,
      provisionalCrosswalkSha256: CROSSWALK_SHA256,
      provisionalScopeVersion: SCOPE_VERSION,
      candidateBasis: "LEGACY_NORMALIZED_STATE_NAME_MATCH",
      canonicalSnapshotDigest,
    };
    const stateData = {
      datasetId: dataset.id, featureId: stateFeature.id, stateId: canonicalState.id,
      canonicalSnapshotKey, reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1",
      evidence: stateEvidence, reviewedByUserId: null, reviewedAt: null,
    };
    const priorState = await tx.administrativeBoundaryStateMapping.findUnique({
      where: { datasetId_featureId: { datasetId: dataset.id, featureId: stateFeature.id } },
    });
    const savedState = priorState
      ? await tx.administrativeBoundaryStateMapping.update({ where: { id: priorState.id }, data: stateData })
      : await tx.administrativeBoundaryStateMapping.create({ data: stateData });
    await writeOperationalAuditEvent(tx, {
      actorUserId: actor.id, entityType: "ADMIN_BOUNDARY_STATE_MAPPING", entityId: savedState.id,
      action: "NIGERIA_BOUNDARY_STATE_MAPPING_PROVISIONAL_OPERATIONAL",
      reason: "Authorized limited provisional parcel geography for the Osun launch scope pending official OSGOF reconciliation.",
      before: priorState ? { reviewStatus: priorState.reviewStatus, mappingMethod: priorState.mappingMethod } : null,
      after: { reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1", stateId: canonicalState.id },
      metadata: operationalScope,
    });

    for (const { expected, lga } of targets) {
      const feature = featureBySourceId.get(expected.sourceFeatureId);
      const crosswalk = selected.find(row => row.level === "LGA" && row.sourceFeatureId === expected.sourceFeatureId).row;
      const evidence = {
        provisionalOperational: true,
        provisionalCrosswalkSha256: CROSSWALK_SHA256,
        provisionalScopeVersion: SCOPE_VERSION,
        candidateBasis: crosswalk.candidate_basis,
        spatialReviewPriority: crosswalk.spatial_review_priority,
        reciprocalDifferentNameLead: crosswalk.reciprocal_different_name_lead === "true",
        intersectionOverUnion: Number(crosswalk.intersection_over_union),
        sourceAreaCoverage: Number(crosswalk.source_area_coverage),
        canonicalSnapshotDigest,
      };
      const data = {
        datasetId: dataset.id, featureId: feature.id, stateId: canonicalState.id, lgaId: lga.id,
        canonicalSnapshotKey, reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1",
        evidence, reviewedByUserId: null, reviewedAt: null,
      };
      const prior = await tx.administrativeBoundaryLgaMapping.findUnique({
        where: { datasetId_featureId: { datasetId: dataset.id, featureId: feature.id } },
      });
      const saved = prior
        ? await tx.administrativeBoundaryLgaMapping.update({ where: { id: prior.id }, data })
        : await tx.administrativeBoundaryLgaMapping.create({ data });
      await writeOperationalAuditEvent(tx, {
        actorUserId: actor.id, entityType: "ADMIN_BOUNDARY_LGA_MAPPING", entityId: saved.id,
        action: "NIGERIA_BOUNDARY_LGA_MAPPING_PROVISIONAL_OPERATIONAL",
        reason: "Authorized limited provisional parcel geography for the Osun launch scope pending official OSGOF reconciliation.",
        before: prior ? { reviewStatus: prior.reviewStatus, mappingMethod: prior.mappingMethod } : null,
        after: { reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1", stateId: canonicalState.id, lgaId: lga.id },
        metadata: { ...operationalScope, sourceFeatureId: feature.sourceFeatureId, canonicalLgaCode: lga.code },
      });
    }

    await tx.administrativeBoundaryDataset.update({
      where: { id: dataset.id },
      data: { manifest: { ...dataset.manifest, provisionalOperational: operationalScope }, verificationRevision: { increment: 1 } },
    });
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 30000 });

  console.log(JSON.stringify({
    outcome: "PROVISIONAL_OSUN_LAUNCH_MAPPINGS_APPLIED",
    mappingCount: 3,
    scope: operationalScope,
    databaseMutationPerformed: true,
    datasetVerificationStatus: "PENDING",
    humanApprovalPerformed: false,
    nationwideOperationalUseEnabled: false,
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
