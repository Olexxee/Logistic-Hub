import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseNigeriaCrosswalkCsv } from "./nigeria-provisional-canonical-crosswalk.js";
import {
  NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
  NIGERIA_PROVISIONAL_SOURCE_VERSION,
} from "./nigeria-administrative-coordinate-resolution.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "./nigeria-boundary-attestation.js";
import { validateServiceZoneBoundary } from "./geojson-boundary.js";
import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";

const SOURCE_KEY = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const CANONICAL_SNAPSHOT_KEY = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
const MAPPING_METHOD = "PROVISIONAL_CROSSWALK_V1";
const DATA_DIRECTORY = resolve(process.cwd(), "data/reference/nigeria/provisional");
const conflict = (code, message) => Object.assign(new Error(message), { statusCode: 409, code });
const forbidden = (code, message) => Object.assign(new Error(message), { statusCode: 403, code });
const notFound = (code, message) => Object.assign(new Error(message), { statusCode: 404, code });
const badRequest = (code, message) => Object.assign(new Error(message), { statusCode: 400, code });
const sha256 = value => createHash("sha256").update(value).digest("hex");
const stableStringify = value => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};

async function loadProvisionalCrosswalk() {
  const [csv, manifestRaw] = await Promise.all([
    readFile(resolve(DATA_DIRECTORY, "grid3-to-canonical-provisional-crosswalk-v1.csv"), "utf8"),
    readFile(resolve(DATA_DIRECTORY, "manifest-v1.json"), "utf8"),
  ]);
  const manifest = JSON.parse(manifestRaw);
  const digest = sha256(csv);
  if (digest !== NIGERIA_PROVISIONAL_CROSSWALK_SHA256 ||
      manifest.integrity?.provisionalCrosswalkCsv !== digest ||
      manifest.status !== "PROVISIONAL_NOT_APPROVED" ||
      manifest.source?.sourceKey !== SOURCE_KEY ||
      manifest.source?.sourceVersion !== NIGERIA_PROVISIONAL_SOURCE_VERSION ||
      `${manifest.source?.hashes?.states ?? ""}-${manifest.source?.hashes?.lgas ?? ""}` !== NIGERIA_PROVISIONAL_SOURCE_VERSION ||
      manifest.controls?.allMappingsPending !== true ||
      manifest.controls?.operationalUseAllowed !== false) {
    throw conflict("PROVISIONAL_CROSSWALK_INTEGRITY_FAILED", "The pinned provisional crosswalk or manifest failed its integrity and policy checks.");
  }
  const rows = parseNigeriaCrosswalkCsv(csv);
  const stateRows = rows.filter(row => row.level === "STATE" && row.canonical_code === "NG-OS");
  const lgaRows = rows.filter(row => row.level === "LGA" && row.canonical_parent_state_code === "NG-OS");
  if (stateRows.length !== 1 || lgaRows.length !== 30 ||
      stateRows[0].review_status !== "PENDING" || stateRows[0].approval_eligible !== "false" || stateRows[0].operational_use_allowed !== "false" ||
      new Set(lgaRows.map(row => row.canonical_code)).size !== 30 || new Set(lgaRows.map(row => row.source_feature_id)).size !== 30 ||
      lgaRows.some(row => row.review_status !== "PENDING" ||
        row.approval_eligible !== "false" || row.operational_use_allowed !== "false")) {
    throw conflict("PROVISIONAL_CROSSWALK_SCOPE_INVALID", "The pinned crosswalk does not contain the expected pending-only Osun State and 30 LGA records.");
  }
  return { csv, digest, manifest, stateRow: stateRows[0], lgaRows };
}

async function serializable(prisma, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(callback, { isolationLevel: "Serializable", timeout: 30000 });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export function createNigeriaProvisionalOperationalScopeService({ prismaClient }) {
  if (!prismaClient) throw new TypeError("A Prisma client is required.");
  return {
    async enable({ actorUserId, stateCode, crosswalkSha256, reason }) {
      if (stateCode !== "NG-OS") {
        throw badRequest("PROVISIONAL_STATE_NOT_ENABLED", "This rollout currently permits provisional operational geography only for Osun State (NG-OS). Other States require a separate scoped rollout.");
      }
      const crosswalk = await loadProvisionalCrosswalk();
      if (crosswalkSha256 !== crosswalk.digest) {
        throw conflict("PROVISIONAL_CROSSWALK_DIGEST_MISMATCH", "The requested crosswalk digest does not match the pinned Osun provisional crosswalk.");
      }
      try {
        return await serializable(prismaClient, async tx => {
        const actor = await tx.user.findUnique({ where: { id: actorUserId }, select: { id: true, role: true, status: true } });
        if (!actor || !["ADMIN", "PLATFORM_OWNER"].includes(actor.role) || actor.status !== "ACTIVE") {
          throw forbidden("ADMIN_SCOPE_APPROVER_REQUIRED", "An active ADMIN or PLATFORM_OWNER is required to enable provisional operational geography.");
        }
        const dataset = await tx.administrativeBoundaryDataset.findUnique({
          where: { sourceKey_sourceVersion: { sourceKey: SOURCE_KEY, sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION } },
        });
        if (!dataset) throw notFound("BOUNDARY_DATASET_NOT_IMPORTED", "The exact pinned GRID3 source release must be imported before enabling an operational scope.");
        const importedSourceVersion = `${dataset.manifest?.files?.states?.sha256 ?? ""}-${dataset.manifest?.files?.lgas?.sha256 ?? ""}`;
        if (dataset.verificationStatus !== "PENDING" || dataset.verifiedAt || dataset.verificationReportSha256 ||
            importedSourceVersion !== NIGERIA_PROVISIONAL_SOURCE_VERSION || dataset.license !== "CC BY 4.0" || !dataset.attribution) {
          throw conflict("PROVISIONAL_DATASET_NOT_PENDING", "Provisional operational scope can only be enabled against the exact unverified PENDING dataset release.");
        }

        const canonicalStates = await tx.state.findMany({
          where: { country: { code: "NG" } },
          include: { country: { select: { code: true } }, lgas: true },
          orderBy: { id: "asc" },
        });
        const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
        const canonicalState = canonicalStates.find(state => state.code === stateCode);
        if (!canonicalState || canonicalState.country?.code !== "NG") {
          throw conflict("CANONICAL_OSUN_STATE_NOT_FOUND", "The canonical Osun State record is missing.");
        }

        const sourceFeatureIds = [crosswalk.stateRow.source_feature_id, ...crosswalk.lgaRows.map(row => row.source_feature_id)];
        const features = await tx.administrativeBoundaryFeature.findMany({
          where: { datasetId: dataset.id, sourceFeatureId: { in: sourceFeatureIds } },
          select: {
            id: true, level: true, sourceFeatureId: true, sourceName: true,
            sourceCode: true, parentSourceCode: true, geometry: true, geometrySha256: true, validationStatus: true,
          },
        });
        const featureByKey = new Map(features.map(feature => [`${feature.level}:${feature.sourceFeatureId}`, feature]));
        const stateFeature = featureByKey.get(`STATE:${crosswalk.stateRow.source_feature_id}`);
        if (!stateFeature || stateFeature.sourceName !== crosswalk.stateRow.source_name ||
            stateFeature.sourceCode !== crosswalk.stateRow.source_code || stateFeature.validationStatus !== "STRUCTURE_VALIDATED" ||
            !validateServiceZoneBoundary(stateFeature.geometry).valid ||
            sha256(stableStringify(stateFeature.geometry)) !== stateFeature.geometrySha256) {
          throw conflict("OSUN_STATE_SOURCE_FEATURE_INVALID", "The imported Osun State source feature is missing, mismatched or structurally invalid.");
        }
        if (canonicalState.code !== crosswalk.stateRow.canonical_code) {
          throw conflict("OSUN_CANONICAL_STATE_CODE_MISMATCH", "The canonical Osun State code differs from the pinned provisional crosswalk.");
        }

        const canonicalLgaByCode = new Map(canonicalState.lgas.map(lga => [lga.code, lga]));
        const lgaFeaturePairs = [];
        for (const row of crosswalk.lgaRows) {
          const feature = featureByKey.get(`LGA:${row.source_feature_id}`);
          const canonicalLga = canonicalLgaByCode.get(row.canonical_code);
          if (!feature || !canonicalLga || feature.sourceName !== row.source_name ||
              feature.sourceCode !== row.source_code ||
              feature.parentSourceCode !== crosswalk.stateRow.source_code ||
              feature.validationStatus !== "STRUCTURE_VALIDATED" ||
              !validateServiceZoneBoundary(feature.geometry).valid ||
              sha256(stableStringify(feature.geometry)) !== feature.geometrySha256) {
            throw conflict("OSUN_LGA_SOURCE_OR_CANONICAL_FEATURE_INVALID", `The source or canonical LGA feature for ${row.source_name} is missing or inconsistent.`);
          }
          lgaFeaturePairs.push({ row, feature, canonicalLga });
        }
        if (lgaFeaturePairs.length !== 30 || canonicalLgaByCode.size !== 30) {
          throw conflict("OSUN_LGA_COVERAGE_MISMATCH", "The canonical Osun State and pinned source release must each contain exactly 30 mapped LGAs.");
        }

        const existingScope = await tx.administrativeBoundaryOperationalScope.findUnique({
          where: { datasetId_stateId: { datasetId: dataset.id, stateId: canonicalState.id } },
        });
        if (existingScope?.status === "ENABLED") {
          if (existingScope.crosswalkSha256 !== crosswalk.digest ||
              existingScope.canonicalSnapshotDigest !== canonicalSnapshotDigest) {
            throw conflict("PROVISIONAL_SCOPE_ALREADY_ENABLED", "An enabled Osun scope exists with a different crosswalk or canonical snapshot. Use a controlled supersession workflow.");
          }
          return {
            id: existingScope.id, stateCode, status: existingScope.status,
            crosswalkSha256: existingScope.crosswalkSha256,
            canonicalSnapshotDigest: existingScope.canonicalSnapshotDigest,
            expectedLgaCount: existingScope.expectedLgaCount,
            idempotent: true,
          };
        }

        const existingStateTarget = await tx.administrativeBoundaryStateMapping.findFirst({
          where: { datasetId: dataset.id, stateId: canonicalState.id, featureId: { not: stateFeature.id } },
        });
        if (existingStateTarget) throw conflict("PROVISIONAL_STATE_TARGET_ALREADY_MAPPED", "The canonical Osun State is already assigned to another source feature.");
        const stateMapping = await tx.administrativeBoundaryStateMapping.findUnique({
          where: { datasetId_featureId: { datasetId: dataset.id, featureId: stateFeature.id } },
        });
        if (stateMapping && (stateMapping.reviewStatus !== "PENDING" || stateMapping.stateId !== canonicalState.id)) {
          throw conflict("PROVISIONAL_STATE_MAPPING_CONFLICT", "The existing Osun State identity mapping has a conflicting decision or target.");
        }
        await tx.administrativeBoundaryStateMapping.upsert({
          where: { datasetId_featureId: { datasetId: dataset.id, featureId: stateFeature.id } },
          create: {
            datasetId: dataset.id, featureId: stateFeature.id, stateId: canonicalState.id,
            canonicalSnapshotKey: CANONICAL_SNAPSHOT_KEY, reviewStatus: "PENDING",
            mappingMethod: MAPPING_METHOD,
            evidence: {
              provisionalOperationalUse: true, legalBoundaryStatus: "NOT_CERTIFIED",
              crosswalkSha256: crosswalk.digest, sourceFeatureId: stateFeature.sourceFeatureId,
              canonicalCode: canonicalState.code, candidateBasis: crosswalk.stateRow.candidate_basis,
            },
          },
          update: {
            canonicalSnapshotKey: CANONICAL_SNAPSHOT_KEY, reviewStatus: "PENDING",
            mappingMethod: MAPPING_METHOD, reviewedByUserId: null, reviewedAt: null,
            evidence: {
              provisionalOperationalUse: true, legalBoundaryStatus: "NOT_CERTIFIED",
              crosswalkSha256: crosswalk.digest, sourceFeatureId: stateFeature.sourceFeatureId,
              canonicalCode: canonicalState.code, candidateBasis: crosswalk.stateRow.candidate_basis,
            },
          },
        });

        for (const { row, feature, canonicalLga } of lgaFeaturePairs) {
          const targetConflict = await tx.administrativeBoundaryLgaMapping.findFirst({
            where: { datasetId: dataset.id, lgaId: canonicalLga.id, featureId: { not: feature.id } },
          });
          if (targetConflict) throw conflict("PROVISIONAL_LGA_TARGET_ALREADY_MAPPED", `The canonical LGA ${canonicalLga.name} is already assigned to another source feature.`);
          const existing = await tx.administrativeBoundaryLgaMapping.findUnique({
            where: { datasetId_featureId: { datasetId: dataset.id, featureId: feature.id } },
          });
          if (existing && (existing.reviewStatus !== "PENDING" ||
              existing.stateId !== canonicalState.id || existing.lgaId !== canonicalLga.id)) {
            throw conflict("PROVISIONAL_LGA_MAPPING_CONFLICT", `The existing mapping for ${row.source_name} has a conflicting decision or target.`);
          }
          const evidence = {
            provisionalOperationalUse: true,
            legalBoundaryStatus: "NOT_CERTIFIED",
            crosswalkSha256: crosswalk.digest,
            sourceFeatureId: feature.sourceFeatureId,
            canonicalCode: canonicalLga.code,
            candidateBasis: row.candidate_basis,
            provisionalStatus: row.provisional_status,
            spatialReview: {
              priority: row.spatial_review_priority || null,
              reciprocalDifferentNameLead: row.reciprocal_different_name_lead === "true",
              intersectionOverUnion: row.intersection_over_union ? Number(row.intersection_over_union) : null,
              exactNameCounterpartCode: row.exact_name_counterpart_code || null,
              bestOverlapCandidateCode: row.best_overlap_candidate_code || null,
            },
          };
          await tx.administrativeBoundaryLgaMapping.upsert({
            where: { datasetId_featureId: { datasetId: dataset.id, featureId: feature.id } },
            create: {
              datasetId: dataset.id, featureId: feature.id, stateId: canonicalState.id, lgaId: canonicalLga.id,
              canonicalSnapshotKey: CANONICAL_SNAPSHOT_KEY, reviewStatus: "PENDING",
              mappingMethod: MAPPING_METHOD, evidence,
            },
            update: {
              stateId: canonicalState.id, lgaId: canonicalLga.id,
              canonicalSnapshotKey: CANONICAL_SNAPSHOT_KEY, reviewStatus: "PENDING",
              mappingMethod: MAPPING_METHOD, reviewedByUserId: null, reviewedAt: null, evidence,
            },
          });
        }

        const scope = await tx.administrativeBoundaryOperationalScope.upsert({
          where: { datasetId_stateId: { datasetId: dataset.id, stateId: canonicalState.id } },
          create: {
            datasetId: dataset.id, stateId: canonicalState.id, status: "ENABLED",
            crosswalkSha256: crosswalk.digest, canonicalSnapshotDigest,
            expectedLgaCount: 30, reason, enabledByUserId: actor.id, enabledAt: new Date(), disabledAt: null,
          },
          update: {
            status: "ENABLED", crosswalkSha256: crosswalk.digest, canonicalSnapshotDigest,
            expectedLgaCount: 30, reason, enabledByUserId: actor.id, enabledAt: new Date(), disabledAt: null,
          },
        });
        const revision = await tx.administrativeBoundaryDataset.updateMany({
          where: { id: dataset.id, verificationRevision: dataset.verificationRevision, updatedAt: dataset.updatedAt, verificationStatus: "PENDING" },
          data: { verificationRevision: { increment: 1 } },
        });
        if (revision.count !== 1) throw conflict("BOUNDARY_DATASET_CHANGED", "The source dataset changed while the provisional operational scope was being enabled.");

        await writeOperationalAuditEvent(tx, {
          actorUserId: actor.id,
          entityType: "ADMIN_BOUNDARY_OPERATIONAL_SCOPE",
          entityId: scope.id,
          action: "NIGERIA_PROVISIONAL_OPERATIONAL_SCOPE_ENABLED",
          reason,
          before: existingScope ? { status: existingScope.status, crosswalkSha256: existingScope.crosswalkSha256 } : null,
          after: {
            status: scope.status, stateId: scope.stateId, crosswalkSha256: scope.crosswalkSha256,
            canonicalSnapshotDigest: scope.canonicalSnapshotDigest, expectedLgaCount: scope.expectedLgaCount,
          },
          metadata: {
            datasetId: dataset.id, sourceVersion: dataset.sourceVersion,
            stateCode, stateName: canonicalState.name,
            sourceFeatureCount: 31, mappingRowsRemainPending: true,
            spatialConflictLgaCount: lgaFeaturePairs.filter(({ row }) => row.reciprocal_different_name_lead === "true").length,
            lowIouLgaCount: lgaFeaturePairs.filter(({ row }) => row.spatial_review_priority === "P1_LOW_IOU_EXACT_NAME").length,
            legalBoundaryStatus: "NOT_CERTIFIED",
            datasetAttested: false, otherStatesEnabled: false, serviceZonesModified: false,
          },
        });
        return {
          id: scope.id, stateCode, stateName: canonicalState.name, status: scope.status,
          datasetId: dataset.id, sourceVersion: dataset.sourceVersion,
          crosswalkSha256: scope.crosswalkSha256,
          canonicalSnapshotDigest: scope.canonicalSnapshotDigest,
          expectedLgaCount: scope.expectedLgaCount,
          mappingRowsRemainPending: true,
          datasetAttested: false, serviceZonesModified: false, idempotent: false,
        };
        });
      } catch (error) {
        if (error?.code === "P2021" || error?.code === "P2022") {
          throw conflict("PROVISIONAL_SCOPE_SCHEMA_MIGRATION_REQUIRED", "Apply the provisional operational-scope database migration before enabling the Osun scope.");
        }
        throw error;
      }
    },
    async disable({ actorUserId, stateCode, reason }) {
      if (stateCode !== "NG-OS") {
        throw badRequest("PROVISIONAL_STATE_NOT_ENABLED", "This rollout currently permits provisional operational geography only for Osun State (NG-OS).");
      }
      try {
        return await serializable(prismaClient, async tx => {
          const actor = await tx.user.findUnique({
            where: { id: actorUserId },
            select: { id: true, role: true, status: true },
          });
          if (!actor || !["ADMIN", "PLATFORM_OWNER"].includes(actor.role) || actor.status !== "ACTIVE") {
            throw forbidden("ADMIN_SCOPE_APPROVER_REQUIRED", "An active ADMIN or PLATFORM_OWNER is required to disable provisional operational geography.");
          }
          const dataset = await tx.administrativeBoundaryDataset.findUnique({
            where: { sourceKey_sourceVersion: { sourceKey: SOURCE_KEY, sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION } },
          });
          if (!dataset) {
            throw notFound("BOUNDARY_DATASET_NOT_IMPORTED", "The pinned GRID3 dataset for the Osun operational scope was not found.");
          }
          const canonicalState = await tx.state.findFirst({
            where: { country: { code: "NG" }, code: stateCode },
            select: { id: true, code: true, name: true },
          });
          if (!canonicalState) {
            throw notFound("CANONICAL_OSUN_STATE_NOT_FOUND", "The canonical Osun State record was not found.");
          }
          const scope = await tx.administrativeBoundaryOperationalScope.findUnique({
            where: { datasetId_stateId: { datasetId: dataset.id, stateId: canonicalState.id } },
          });
          if (!scope || scope.status === "DISABLED") {
            return {
              id: scope?.id ?? null,
              stateCode,
              status: "DISABLED",
              datasetId: dataset.id,
              idempotent: true,
            };
          }

          const disabledAt = new Date();
          const updatedScope = await tx.administrativeBoundaryOperationalScope.update({
            where: { datasetId_stateId: { datasetId: dataset.id, stateId: canonicalState.id } },
            data: { status: "DISABLED", disabledAt },
          });
          const revision = await tx.administrativeBoundaryDataset.updateMany({
            where: {
              id: dataset.id,
              verificationRevision: dataset.verificationRevision,
              updatedAt: dataset.updatedAt,
            },
            data: { verificationRevision: { increment: 1 } },
          });
          if (revision.count !== 1) {
            throw conflict("BOUNDARY_DATASET_CHANGED", "The source dataset changed while the provisional operational scope was being disabled.");
          }

          await writeOperationalAuditEvent(tx, {
            actorUserId: actor.id,
            entityType: "ADMIN_BOUNDARY_OPERATIONAL_SCOPE",
            entityId: scope.id,
            action: "NIGERIA_PROVISIONAL_OPERATIONAL_SCOPE_DISABLED",
            reason,
            before: {
              status: scope.status,
              crosswalkSha256: scope.crosswalkSha256,
              canonicalSnapshotDigest: scope.canonicalSnapshotDigest,
            },
            after: {
              status: updatedScope.status,
              stateId: updatedScope.stateId,
              crosswalkSha256: updatedScope.crosswalkSha256,
              disabledAt: updatedScope.disabledAt?.toISOString() ?? null,
            },
            metadata: {
              datasetId: dataset.id,
              sourceVersion: dataset.sourceVersion,
              stateCode,
              stateName: canonicalState.name,
              mappingRowsRemainPending: true,
              datasetAttested: false,
              otherStatesEnabled: false,
              serviceZonesModified: false,
            },
          });
          return {
            id: updatedScope.id,
            stateCode,
            stateName: canonicalState.name,
            status: updatedScope.status,
            datasetId: dataset.id,
            sourceVersion: dataset.sourceVersion,
            crosswalkSha256: updatedScope.crosswalkSha256,
            expectedLgaCount: updatedScope.expectedLgaCount,
            mappingRowsRemainPending: true,
            datasetAttested: false,
            serviceZonesModified: false,
            idempotent: false,
          };
        });
      } catch (error) {
        if (error?.code === "P2021" || error?.code === "P2022") {
          throw conflict("PROVISIONAL_SCOPE_SCHEMA_MIGRATION_REQUIRED", "Apply the provisional operational-scope database migration before disabling the Osun scope.");
        }
        throw error;
      }
    },
  };
}
