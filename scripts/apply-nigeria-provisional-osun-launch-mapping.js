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
const EXPECTED_SOURCE_VERSION = "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9";
const SCOPE_VERSION = "OSUN_IFE_CENTRAL_OSOGBO_V1";
const OPERATIONAL_SCOPE = {
  stateCode: "NG-OS",
  lgaCodes: ["NG030011", "NG030030"],
};
const OPERATIONAL_FEATURES = new Map([
  ["1156", { level: "STATE", sourceCode: "OS", sourceName: "Osun", canonicalCode: "NG-OS", geometrySha256: "01e5ac085fb8696edd2ca58a3760a2fc35ef91f346001e35dba17ead8cfad725" }],
  ["28583", { level: "LGA", sourceCode: "30011", sourceName: "Ife Central", canonicalCode: "NG030011", geometrySha256: "340348fdfcdc221fc8a74a43a6062b4b69cba67f761790ce17d04c28f6db55f0", priority: "P2_MODERATE_IOU_EXACT_NAME", iou: 0.6550599966084658, coverage: 0.7017872843549102 }],
  ["28654", { level: "LGA", sourceCode: "30030", sourceName: "Osogbo", canonicalCode: "NG030030", geometrySha256: "af43868efc6f84e8a3b004997f491c53dca8b9dba69f0caf559cae15b35ddb7c", priority: "P2_MODERATE_IOU_EXACT_NAME", iou: 0.5285557435665762, coverage: 0.5722125743575498 }],
]);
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
function assertUnique(rows, key, label) {
  const values = new Set();
  for (const row of rows) {
    const value = row[key];
    if (!value || values.has(value)) throw new Error(`Missing or duplicate ${label}: ${value ?? "null"}.`);
    values.add(value);
  }
}
const chunks = (rows, size = 50) => Array.from({ length: Math.ceil(rows.length / size) }, (_, index) => rows.slice(index * size, (index + 1) * size));

async function main() {
  const [csv, manifestRaw] = await Promise.all([
    readFile(resolve(directory, "grid3-to-canonical-provisional-crosswalk-v1.csv"), "utf8"),
    readFile(resolve(directory, "manifest-v1.json"), "utf8"),
  ]);
  const manifest = JSON.parse(manifestRaw);
  const crosswalkSha256 = sha(csv);
  if (crosswalkSha256 !== CROSSWALK_SHA256 || crosswalkSha256 !== manifest.integrity?.provisionalCrosswalkCsv) {
    throw new Error("The provisional crosswalk does not match its pinned SHA-256.");
  }
  const sourceVersion = manifest.source?.sourceVersion;
  if (sourceVersion !== EXPECTED_SOURCE_VERSION || sourceVersion !== `${manifest.source?.hashes?.states ?? ""}-${manifest.source?.hashes?.lgas ?? ""}` || manifest.source?.sourceKey !== "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES") {
    throw new Error("The provisional crosswalk source identity is invalid.");
  }
  const crosswalkRows = parseNigeriaCrosswalkCsv(csv);
  const stateRows = crosswalkRows.filter(row => row.level === "STATE");
  const lgaRows = crosswalkRows.filter(row => row.level === "LGA");
  if (stateRows.length !== 37 || lgaRows.length !== 774 || crosswalkRows.length !== 811) {
    throw new Error(`Expected 37 State + 774 LGA mappings; received ${stateRows.length} + ${lgaRows.length}.`);
  }
  assertUnique(crosswalkRows, "source_feature_id", "source feature ID");
  assertUnique(stateRows, "source_code", "GRID3 State source code");
  assertUnique(lgaRows, "source_code", "GRID3 LGA source code");
  assertUnique(stateRows, "canonical_code", "canonical State code");
  assertUnique(lgaRows, "canonical_code", "canonical LGA code");

  const dataset = await prisma.administrativeBoundaryDataset.findUnique({
    where: { sourceKey_sourceVersion: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion } },
  });
  if (!dataset) throw new Error("The exact pinned GRID3 source release must be imported before provisional mapping.");
  if (dataset.verificationStatus !== "PENDING" || dataset.verifiedAt || dataset.verificationReportSha256) {
    throw new Error("Only an unattested PENDING GRID3 dataset can receive provisional crosswalk mappings.");
  }
  const [features, canonicalStates, existingStateMappings, existingLgaMappings] = await Promise.all([
    prisma.administrativeBoundaryFeature.findMany({ where: { datasetId: dataset.id } }),
    prisma.state.findMany({
      where: { country: { code: "NG" } },
      include: { country: { select: { code: true } }, lgas: true },
      orderBy: { id: "asc" },
    }),
    prisma.administrativeBoundaryStateMapping.findMany({ where: { datasetId: dataset.id } }),
    prisma.administrativeBoundaryLgaMapping.findMany({ where: { datasetId: dataset.id } }),
  ]);
  if (features.length !== 811) throw new Error(`Expected 811 imported GRID3 features; received ${features.length}.`);
  const featureBySourceId = new Map(features.map(row => [row.sourceFeatureId, row]));
  if (featureBySourceId.size !== 811) throw new Error("Imported GRID3 source feature IDs are not unique.");
  const stateByCode = new Map(canonicalStates.map(row => [row.code, row]));
  const lgaByCode = new Map(canonicalStates.flatMap(state => state.lgas.map(lga => [lga.code, { ...lga, state }])));
  if (canonicalStates.length !== 37 || stateByCode.size !== 37 || lgaByCode.size !== 774) {
    throw new Error(`Expected 37 unique canonical States and 774 unique canonical LGAs; received ${stateByCode.size} and ${lgaByCode.size}.`);
  }

  const canonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  const stateMappingData = [];
  const lgaMappingData = [];
  const stateCandidateByCanonicalCode = new Map(stateRows.map(row => [row.canonical_code, row]));
  for (const row of crosswalkRows) {
    const feature = featureBySourceId.get(row.source_feature_id);
    if (!feature || feature.level !== row.level || feature.sourceCode !== row.source_code ||
        feature.sourceName !== row.source_name ||
        (row.level === "LGA" && feature.parentSourceCode !== row.source_parent_state_code) ||
        feature.validationStatus !== "STRUCTURE_VALIDATED" ||
        sha(stable(feature.geometry)) !== feature.geometrySha256) {
      throw new Error(`Imported source feature identity or geometry hash mismatch: ${row.source_name} (${row.source_feature_id}).`);
    }
    const state = stateByCode.get(row.level === "STATE" ? row.canonical_code : row.canonical_parent_state_code);
    if (!state || state.country?.code !== "NG") throw new Error(`Canonical State target not found for ${row.source_name}.`);

    const operational = OPERATIONAL_FEATURES.get(row.source_feature_id);
    if (operational) {
      if (row.level !== operational.level || row.source_code !== operational.sourceCode ||
          row.source_name !== operational.sourceName || row.canonical_code !== operational.canonicalCode ||
          feature.geometrySha256 !== operational.geometrySha256) {
        throw new Error(`Operational launch feature no longer matches its pinned identity/geometry: ${row.source_name}.`);
      }
      if (row.level === "LGA" &&
          (row.spatial_review_priority !== operational.priority ||
            row.reciprocal_different_name_lead !== "false" ||
            Number(row.intersection_over_union) !== operational.iou ||
            Number(row.source_area_coverage) !== operational.coverage)) {
        throw new Error(`Operational launch candidate evidence changed: ${row.source_name}.`);
      }
    }

    const evidence = {
      provisionalCrosswalkSha256: CROSSWALK_SHA256,
      provisionalOperational: Boolean(operational),
      provisionalScopeVersion: operational ? SCOPE_VERSION : null,
      candidateBasis: row.candidate_basis,
      canonicalSnapshotDigest,
      spatialReviewPriority: row.spatial_review_priority || null,
      reciprocalDifferentNameLead: row.reciprocal_different_name_lead === "true",
      intersectionOverUnion: row.intersection_over_union ? Number(row.intersection_over_union) : null,
      sourceAreaCoverage: row.source_area_coverage ? Number(row.source_area_coverage) : null,
      ochaComparison: {
        pcode: row.ocha_comparison_pcode || null,
        name: row.ocha_comparison_name || null,
      },
      exactNameCounterpart: {
        code: row.exact_name_counterpart_code || null,
        name: row.exact_name_counterpart_name || null,
        iou: row.exact_name_iou ? Number(row.exact_name_iou) : null,
      },
      bestOverlapCandidate: {
        code: row.best_overlap_candidate_code || null,
        name: row.best_overlap_candidate_name || null,
        iou: row.best_overlap_iou ? Number(row.best_overlap_iou) : null,
        sourceCoverage: row.best_overlap_source_coverage ? Number(row.best_overlap_source_coverage) : null,
      },
    };
    if (row.level === "STATE") {
      stateMappingData.push({
        datasetId: dataset.id, featureId: feature.id, stateId: state.id,
        canonicalSnapshotKey, reviewStatus: "PENDING",
        mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence,
        reviewedByUserId: null, reviewedAt: null,
      });
    } else {
      const canonicalLga = lgaByCode.get(row.canonical_code);
      const parentCandidate = stateCandidateByCanonicalCode.get(row.canonical_parent_state_code);
      if (!canonicalLga || canonicalLga.stateId !== state.id ||
          canonicalLga.state.code !== row.canonical_parent_state_code ||
          canonicalLga.name !== row.canonical_name ||
          !parentCandidate || parentCandidate.source_code !== row.source_parent_state_code) {
        throw new Error(`Canonical LGA or parent-State target mismatch for ${row.source_name}.`);
      }
      lgaMappingData.push({
        datasetId: dataset.id, featureId: feature.id, stateId: state.id, lgaId: canonicalLga.id,
        canonicalSnapshotKey, reviewStatus: "PENDING",
        mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence,
        reviewedByUserId: null, reviewedAt: null,
      });
    }
  }
  if (stateMappingData.length !== 37 || lgaMappingData.length !== 774) {
    throw new Error("The complete provisional crosswalk did not produce exactly 37 State and 774 LGA mappings.");
  }
  assertUnique(stateMappingData, "stateId", "canonical State database target");
  assertUnique(lgaMappingData, "lgaId", "canonical LGA database target");

  const operationalScope = {
    scopeVersion: SCOPE_VERSION,
    crosswalkSha256: CROSSWALK_SHA256,
    sourceVersion,
    canonicalSnapshotKey,
    canonicalSnapshotDigest,
    stateCode: OPERATIONAL_SCOPE.stateCode,
    lgaCodes: OPERATIONAL_SCOPE.lgaCodes,
  };
  const allExisting = [...existingStateMappings, ...existingLgaMappings];
  const alreadyApplied = existingStateMappings.length === 37 &&
    existingLgaMappings.length === 774 &&
    stateMappingData.every(expected => {
      const existing = existingStateMappings.find(row => row.featureId === expected.featureId);
      return existing?.reviewStatus === "PENDING" &&
        existing?.stateId === expected.stateId &&
        existing?.mappingMethod === expected.mappingMethod &&
        existing?.evidence?.provisionalCrosswalkSha256 === CROSSWALK_SHA256 &&
        existing?.evidence?.provisionalOperational === expected.evidence.provisionalOperational &&
        existing?.evidence?.candidateBasis === expected.evidence.candidateBasis &&
        existing?.evidence?.canonicalSnapshotDigest === canonicalSnapshotDigest;
    }) &&
    lgaMappingData.every(expected => {
      const existing = existingLgaMappings.find(row => row.featureId === expected.featureId);
      return existing?.reviewStatus === "PENDING" &&
        existing?.stateId === expected.stateId &&
        existing?.lgaId === expected.lgaId &&
        existing?.mappingMethod === expected.mappingMethod &&
        existing?.evidence?.provisionalCrosswalkSha256 === CROSSWALK_SHA256 &&
        existing?.evidence?.provisionalOperational === expected.evidence.provisionalOperational &&
        existing?.evidence?.candidateBasis === expected.evidence.candidateBasis &&
        existing?.evidence?.spatialReviewPriority === expected.evidence.spatialReviewPriority &&
        existing?.evidence?.reciprocalDifferentNameLead === expected.evidence.reciprocalDifferentNameLead &&
        existing?.evidence?.intersectionOverUnion === expected.evidence.intersectionOverUnion &&
        existing?.evidence?.sourceAreaCoverage === expected.evidence.sourceAreaCoverage &&
        existing?.evidence?.canonicalSnapshotDigest === canonicalSnapshotDigest;
    }) &&
    dataset.manifest?.provisionalOperational?.scopeVersion === SCOPE_VERSION &&
    dataset.manifest?.provisionalOperational?.crosswalkSha256 === CROSSWALK_SHA256 &&
    dataset.manifest?.provisionalOperational?.canonicalSnapshotDigest === canonicalSnapshotDigest;

  if (allExisting.length > 0 && !alreadyApplied) {
    throw new Error("The dataset has partial, reviewed or conflicting mapping rows. Reconcile them before applying the full provisional crosswalk; no rows were changed.");
  }

  const plan = {
    mode: apply ? "APPLY" : "DRY_RUN",
    datasetId: dataset.id,
    datasetVersion: dataset.sourceVersion,
    canonicalSnapshotKey,
    canonicalSnapshotDigest,
    mappings: { states: stateMappingData.length, lgas: lgaMappingData.length, total: 811 },
    operationalScope: {
      state: "Osun",
      lgas: ["Ife Central", "Osogbo"],
      operationalMappings: 3,
    },
    reviewState: "PENDING",
    approvalPerformed: false,
    alreadyApplied,
    databaseMutationPerformed: false,
  };
  console.log(JSON.stringify(plan, null, 2));
  if (!apply) {
    console.log("Dry run only. Use --apply --confirm-production --actor-user-id=<active-admin-id> to persist all 811 pending mappings.");
    return;
  }
  if (alreadyApplied) {
    console.log("The exact 811-row provisional crosswalk is already applied; no database mutation performed.");
    return;
  }
  if (allExisting.length !== 0) throw new Error("Partial mappings are not eligible for automatic continuation.");
  if (!confirmProduction && isProductionTarget()) {
    throw new Error("Production database detected. Explicit --confirm-production is required.");
  }
  if (!actorUserId) throw new Error("Apply requires --actor-user-id=<active-admin-id> for operational audit attribution.");

  await prisma.$transaction(async tx => {
    const actor = await tx.user.findFirst({
      where: { id: actorUserId, role: { in: ["ADMIN", "PLATFORM_OWNER"] }, status: "ACTIVE" },
      select: { id: true },
    });
    if (!actor) throw new Error("The mapping actor must be an active ADMIN or PLATFORM_OWNER user.");
    const currentDataset = await tx.administrativeBoundaryDataset.findUnique({ where: { id: dataset.id } });
    if (!currentDataset || currentDataset.updatedAt.getTime() !== dataset.updatedAt.getTime() ||
        currentDataset.verificationRevision !== dataset.verificationRevision ||
        currentDataset.verificationStatus !== "PENDING") {
      throw new Error("The source dataset changed after dry-run. Regenerate and review the plan.");
    }
    const currentCanonicalStates = await tx.state.findMany({
      where: { country: { code: "NG" } },
      include: { country: { select: { code: true } }, lgas: true },
      orderBy: { id: "asc" },
    });
    const currentDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: currentCanonicalStates });
    if (currentDigest !== canonicalSnapshotDigest) {
      throw new Error("Canonical Nigerian geography changed after dry-run. Regenerate and review the plan.");
    }
    for (const batch of chunks(stateMappingData)) {
      await tx.administrativeBoundaryStateMapping.createMany({ data: batch });
    }
    for (const batch of chunks(lgaMappingData)) {
      await tx.administrativeBoundaryLgaMapping.createMany({ data: batch });
    }
    await tx.administrativeBoundaryDataset.update({
      where: { id: dataset.id },
      data: {
        manifest: { ...dataset.manifest, provisionalOperational: operationalScope },
        verificationRevision: { increment: 1 },
      },
    });
    await writeOperationalAuditEvent(tx, {
      actorUserId: actor.id,
      entityType: "ADMIN_BOUNDARY_DATASET",
      entityId: dataset.id,
      action: "NIGERIA_BOUNDARY_PROVISIONAL_CROSSWALK_IMPORTED",
      reason: "Authorized provisional mapping of the complete 37-State/774-LGA GRID3 crosswalk. Only Osun / Ife Central / Osogbo are enabled for provisional operational resolution; all 811 identity mappings remain pending.",
      before: {
        stateMappings: existingStateMappings.length,
        lgaMappings: existingLgaMappings.length,
        verificationStatus: dataset.verificationStatus,
      },
      after: {
        stateMappings: stateMappingData.length,
        lgaMappings: lgaMappingData.length,
        verificationStatus: "PENDING",
        provisionalOperationalScope: operationalScope,
      },
      metadata: {
        ...operationalScope,
        totalMappings: 811,
        pendingMappings: 811,
        approvedMappings: 0,
        operationalLgaCodes: OPERATIONAL_SCOPE.lgaCodes,
        nationwideOperationalUseEnabled: false,
      },
    });
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 120000 });

  console.log(JSON.stringify({
    outcome: "PROVISIONAL_CROSSWALK_IMPORTED",
    mappings: { states: 37, lgas: 774, total: 811 },
    operationalScope: { state: "Osun", lgas: ["Ife Central", "Osogbo"] },
    datasetVerificationStatus: "PENDING",
    humanApprovalPerformed: false,
    nationwideOperationalUseEnabled: false,
    databaseMutationPerformed: true,
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
