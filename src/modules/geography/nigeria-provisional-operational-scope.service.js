import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseNigeriaCrosswalkCsv } from "./nigeria-provisional-canonical-crosswalk.js";
import {
  NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
  NIGERIA_PROVISIONAL_SOURCE_VERSION,
} from "./nigeria-administrative-coordinate-resolution.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "./nigeria-boundary-attestation.js";
import { verifyNigeriaCanonicalSnapshotContract } from "./nigeria-canonical-snapshot-contract.js";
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
      return await prisma.$transaction(callback, { isolationLevel: "Serializable", maxWait: 10000, timeout: 60000 });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export function createNigeriaProvisionalOperationalScopeService({ prismaClient, digestCanonicalSnapshot = nigeriaCanonicalGeographySnapshotDigest }) {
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
        const canonicalSnapshotDigest = digestCanonicalSnapshot({ canonicalStates });
        const canonicalState = canonicalStates.find(state => state.code === stateCode);
        if (!canonicalState || canonicalState.country?.code !== "NG") {
          throw conflict("CANONICAL_OSUN_STATE_NOT_FOUND", "The canonical Osun State record is missing.");
        }

        const sourceFeatureIds = [crosswalk.stateRow.source_feature_id, ...crosswalk.lgaRows.map(row => row.source_feature_id)];
        const features = await tx.administrativeBoundaryFeature.findMany({
          where: { datasetId: dataset.id, sourceFeatureId: { in: sourceFeatureIds } },
          select: {
            id: true, level: true, sourceFeatureId: true, sourceName: true,
            sourceCode: true, parentSourceCode: true, parentSourceName: true, geometry: true, geometrySha256: true, validationStatus: true,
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
        // Claim the dataset revision before mapping writes. Database triggers on
        // feature/mapping tables advance the revision again as those rows change.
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
        if (stateMapping && stateMapping.mappingMethod !== MAPPING_METHOD) {
          throw conflict("PROVISIONAL_STATE_MAPPING_CONFLICT", "The existing Osun State mapping was not created from the pinned provisional crosswalk.");
        }
        if (!stateMapping) {
          await tx.administrativeBoundaryStateMapping.createMany({
            data: [{
              datasetId: dataset.id, featureId: stateFeature.id, stateId: canonicalState.id,
              canonicalSnapshotKey: CANONICAL_SNAPSHOT_KEY, reviewStatus: "PENDING",
              mappingMethod: MAPPING_METHOD,
              evidence: {
                provisionalOperationalUse: true, legalBoundaryStatus: "NOT_CERTIFIED",
                crosswalkSha256: crosswalk.digest, sourceFeatureId: stateFeature.sourceFeatureId,
                canonicalCode: canonicalState.code, candidateBasis: crosswalk.stateRow.candidate_basis,
              },
            }],
            skipDuplicates: true,
          });
          const insertedStateMapping = await tx.administrativeBoundaryStateMapping.findUnique({
            where: { datasetId_featureId: { datasetId: dataset.id, featureId: stateFeature.id } },
          });
          if (!insertedStateMapping || insertedStateMapping.reviewStatus !== "PENDING" ||
              insertedStateMapping.stateId !== canonicalState.id || insertedStateMapping.mappingMethod !== MAPPING_METHOD) {
            throw conflict("PROVISIONAL_STATE_MAPPING_CONFLICT", "The Osun State mapping changed while the provisional scope was being enabled.");
          }
        }

        const lgaFeatureIds = lgaFeaturePairs.map(({ feature }) => feature.id);
        const canonicalLgaIds = lgaFeaturePairs.map(({ canonicalLga }) => canonicalLga.id);
        const [targetConflicts, existingLgaMappings] = await Promise.all([
          tx.administrativeBoundaryLgaMapping.findMany({
            where: {
              datasetId: dataset.id,
              lgaId: { in: canonicalLgaIds },
              featureId: { notIn: lgaFeatureIds },
            },
            select: { id: true, lgaId: true, featureId: true },
          }),
          tx.administrativeBoundaryLgaMapping.findMany({
            where: { datasetId: dataset.id, featureId: { in: lgaFeatureIds } },
            select: { id: true, featureId: true, stateId: true, lgaId: true, reviewStatus: true, mappingMethod: true },
          }),
        ]);
        const targetConflictByLgaId = new Map(targetConflicts.map(mapping => [mapping.lgaId, mapping]));
        const existingFeatureMappingIds = new Set();
        for (const mapping of existingLgaMappings) {
          if (existingFeatureMappingIds.has(mapping.featureId)) {
            throw conflict("PROVISIONAL_LGA_MAPPING_CONFLICT", "A source LGA feature has multiple existing mappings.");
          }
          existingFeatureMappingIds.add(mapping.featureId);
        }
        const existingMappingByFeatureId = new Map(existingLgaMappings.map(mapping => [mapping.featureId, mapping]));

        const missingLgaMappingRows = [];
        for (const { row, feature, canonicalLga } of lgaFeaturePairs) {
          if (targetConflictByLgaId.has(canonicalLga.id)) {
            throw conflict("PROVISIONAL_LGA_TARGET_ALREADY_MAPPED", `The canonical LGA ${canonicalLga.name} is already assigned to another source feature.`);
          }
          const existing = existingMappingByFeatureId.get(feature.id);
          if (existing && (existing.reviewStatus !== "PENDING" ||
              existing.stateId !== canonicalState.id || existing.lgaId !== canonicalLga.id ||
              existing.mappingMethod !== MAPPING_METHOD)) {
            throw conflict("PROVISIONAL_LGA_MAPPING_CONFLICT", `The existing mapping for ${row.source_name} has a conflicting decision or target.`);
          }
          if (existing) continue;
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
          missingLgaMappingRows.push({
            datasetId: dataset.id, featureId: feature.id, stateId: canonicalState.id, lgaId: canonicalLga.id,
            canonicalSnapshotKey: CANONICAL_SNAPSHOT_KEY, reviewStatus: "PENDING",
            mappingMethod: MAPPING_METHOD, evidence,
          });
        }
        if (missingLgaMappingRows.length) {
          await tx.administrativeBoundaryLgaMapping.createMany({
            data: missingLgaMappingRows,
            skipDuplicates: true,
          });
        }
        const finalLgaMappings = await tx.administrativeBoundaryLgaMapping.findMany({
          where: { datasetId: dataset.id, featureId: { in: lgaFeatureIds } },
          select: { id: true, featureId: true, stateId: true, lgaId: true, reviewStatus: true, mappingMethod: true },
        });
        const finalMappingByFeatureId = new Map(finalLgaMappings.map(mapping => [mapping.featureId, mapping]));
        if (finalLgaMappings.length !== 30 || lgaFeaturePairs.some(({ feature, canonicalLga }) => {
          const mapping = finalMappingByFeatureId.get(feature.id);
          return !mapping || mapping.reviewStatus !== "PENDING" ||
            mapping.stateId !== canonicalState.id || mapping.lgaId !== canonicalLga.id ||
            mapping.mappingMethod !== MAPPING_METHOD;
        })) {
          throw conflict("PROVISIONAL_LGA_MAPPING_CONFLICT", "The complete Osun LGA mapping set changed while the provisional scope was being enabled.");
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
          where: { id: dataset.id, verificationRevision: dataset.verificationRevision, verificationStatus: "PENDING" },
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

    async enableReviewed({ actorUserId, stateCode, reason }) {
      if (stateCode !== "NG-OS") {
        throw badRequest("REVIEWED_STATE_NOT_ENABLED", "Reviewed operational geography is restricted to Osun (NG-OS) during this rollout.");
      }
      const crosswalk = await loadProvisionalCrosswalk();
      try {
        return await serializable(prismaClient, async tx => {
          const actor = await tx.user.findUnique({
            where: { id: actorUserId },
            select: { id: true, role: true, status: true },
          });
          if (!actor || !["ADMIN", "PLATFORM_OWNER"].includes(actor.role) || actor.status !== "ACTIVE") {
            throw forbidden("ADMIN_SCOPE_APPROVER_REQUIRED", "An active ADMIN or PLATFORM_OWNER is required to enable reviewed Osun operational geography.");
          }

          const dataset = await tx.administrativeBoundaryDataset.findUnique({
            where: { sourceKey_sourceVersion: { sourceKey: SOURCE_KEY, sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION } },
          });
          if (!dataset) throw notFound("BOUNDARY_DATASET_NOT_IMPORTED", "The exact pinned GRID3 source release must be imported before enabling a reviewed scope.");
          const importedSourceVersion = `${dataset.manifest?.files?.states?.sha256 ?? ""}-${dataset.manifest?.files?.lgas?.sha256 ?? ""}`;
          if (dataset.verificationStatus !== "PENDING" || dataset.verifiedAt || dataset.verificationReportSha256 ||
              importedSourceVersion !== NIGERIA_PROVISIONAL_SOURCE_VERSION || dataset.license !== "CC BY 4.0" || !dataset.attribution) {
            throw conflict("REVIEWED_DATASET_NOT_PENDING", "Reviewed Osun scope requires the exact pinned source dataset to remain nationally PENDING and unattested.");
          }

          const canonicalStates = await tx.state.findMany({
            where: { country: { code: "NG" } },
            include: { country: { select: { code: true } }, lgas: true },
            orderBy: { id: "asc" },
          });
          const snapshot = verifyNigeriaCanonicalSnapshotContract({
            canonicalStates,
            digestSnapshot: digestCanonicalSnapshot,
          });
          const canonicalState = canonicalStates.find(state => state.code === stateCode);
          if (!canonicalState || canonicalState.country?.code !== "NG") {
            throw conflict("CANONICAL_OSUN_STATE_NOT_FOUND", "The canonical Osun State record is missing.");
          }

          const expectedRows = [crosswalk.stateRow, ...crosswalk.lgaRows];
          const expectedSourceIds = expectedRows.map(row => row.source_feature_id);
          if (new Set(expectedSourceIds).size !== 31 || expectedRows.length !== 31) {
            throw conflict("REVIEWED_OSUN_SOURCE_INVENTORY_INVALID", "The pinned source inventory must contain 31 unique Osun feature identities.");
          }
          const features = await tx.administrativeBoundaryFeature.findMany({
            where: { datasetId: dataset.id, sourceFeatureId: { in: expectedSourceIds } },
            select: {
              id: true, datasetId: true, level: true, sourceFeatureId: true, sourceName: true,
              sourceCode: true, parentSourceCode: true, parentSourceName: true, geometry: true, geometrySha256: true, validationStatus: true,
            },
          });
          const featureByKey = new Map(features.map(feature => [`${feature.level}:${feature.sourceFeatureId}`, feature]));
          if (features.length !== 31 || featureByKey.size !== 31) {
            throw conflict("REVIEWED_OSUN_SOURCE_INVENTORY_INCOMPLETE", "The current dataset must contain exactly the pinned Osun State and 30 LGA source features.");
          }

          const stateFeature = featureByKey.get(`STATE:${crosswalk.stateRow.source_feature_id}`);
          if (!stateFeature || stateFeature.sourceName !== crosswalk.stateRow.source_name ||
              stateFeature.sourceCode !== crosswalk.stateRow.source_code || stateFeature.validationStatus !== "STRUCTURE_VALIDATED" ||
              !validateServiceZoneBoundary(stateFeature.geometry).valid ||
              sha256(stableStringify(stateFeature.geometry)) !== stateFeature.geometrySha256) {
            throw conflict("REVIEWED_OSUN_STATE_FEATURE_INVALID", "The Osun State source identity, geometry, or geometry hash is invalid.");
          }

          const stateMapping = await tx.administrativeBoundaryStateMapping.findUnique({
            where: { datasetId_featureId: { datasetId: dataset.id, featureId: stateFeature.id } },
          });
          const stateTargetMappings = await tx.administrativeBoundaryStateMapping.findMany({
            where: { datasetId: dataset.id, stateId: canonicalState.id },
          });
          const validReviewedMapping = (mapping, feature, level, canonicalTarget, parentFeature = null) => {
            const decision = mapping?.evidence?.decision;
            const review = decision?.decision;
            const evidence = decision?.evidence;
            const publishers = new Set((Array.isArray(evidence) ? evidence : [])
              .filter(item => item?.publisher?.trim() && item?.url?.trim() &&
                item?.evidenceType?.trim() && Array.isArray(item.supports) &&
                item.supports.length > 0 && item?.relevanceRationale?.trim())
              .map(item => item.publisher.trim().toLocaleLowerCase("en")));
            const requiredPublishers = level === "LGA" ? 2 : 1;
            const spatialStatus = decision?.spatialAssessment?.status;
            const spatialConflictDisposition = review?.spatialConflictDisposition;
            const source = decision?.source;
            const corroboratingSource = decision?.corroboratingSource;
            return mapping?.reviewStatus === "APPROVED" &&
              decision?.schemaVersion === 1 &&
              decision?.level === level &&
              mapping.featureLevel === level &&
              decision?.decision?.status === "APPROVED" &&
              mapping.mappingMethod === decision.classification &&
              mapping.canonicalSnapshotKey === snapshot.key &&
              mapping.evidence?.canonicalSnapshot?.key === snapshot.key &&
              mapping.evidence?.canonicalSnapshot?.digest === snapshot.digest &&
              decision?.canonical?.stateId === mapping.stateId &&
              decision?.canonical?.stateName === (level === "STATE" ? canonicalTarget?.name : canonicalState.name) &&
              (level !== "LGA" || (decision?.canonical?.lgaId === mapping.lgaId &&
                decision?.canonical?.lgaName === canonicalTarget?.name &&
                decision?.canonical?.parentStateId === canonicalState.id)) &&
              source?.datasetKey === dataset.sourceKey &&
              source?.featureId === feature?.sourceFeatureId &&
              source?.code === feature?.sourceCode &&
              source?.name === feature?.sourceName &&
              (level !== "LGA" || (source?.parentFeatureId === parentFeature?.sourceFeatureId &&
                source?.parentCode === feature?.parentSourceCode &&
                source?.parentName === feature?.parentSourceName)) &&
              Boolean(corroboratingSource?.datasetKey) &&
              corroboratingSource.datasetKey !== dataset.sourceKey &&
              Boolean(corroboratingSource?.featureId && corroboratingSource?.code && corroboratingSource?.name) &&
              Boolean(mapping.reviewedByUserId) &&
              mapping.reviewedAt instanceof Date &&
              Boolean(review?.rationale?.trim()) &&
              Boolean(review?.reviewerUserId) &&
              review.reviewerUserId === mapping.reviewedByUserId &&
              Boolean(review?.reviewedAt) &&
              new Date(review.reviewedAt).toISOString() === mapping.reviewedAt.toISOString() &&
              publishers.size >= requiredPublishers &&
              ["CONSISTENT", "MATERIAL_DIVERGENCE"].includes(spatialStatus) &&
              (spatialStatus !== "MATERIAL_DIVERGENCE" || Boolean(spatialConflictDisposition));
          };
          if (!stateMapping || stateTargetMappings.length !== 1 || stateTargetMappings[0].id !== stateMapping.id ||
              stateMapping.stateId !== canonicalState.id || !validReviewedMapping(stateMapping, stateFeature, "STATE", canonicalState)) {
            throw conflict("REVIEWED_OSUN_STATE_MAPPING_INVALID", "Osun requires one approved State mapping with matching snapshot evidence, rationale, reviewer identity, and review timestamp.");
          }

          const canonicalLgaByCode = new Map(canonicalState.lgas.map(lga => [lga.code, lga]));
          if (canonicalLgaByCode.size !== 30) {
            throw conflict("REVIEWED_OSUN_CANONICAL_LGA_INVENTORY_INVALID", "The canonical Osun State must contain exactly 30 LGAs.");
          }
          const lgaMappings = await tx.administrativeBoundaryLgaMapping.findMany({
            where: { datasetId: dataset.id, stateId: canonicalState.id },
          });
          if (lgaMappings.length !== 30) {
            throw conflict("REVIEWED_OSUN_LGA_MAPPING_COUNT_INVALID", "Reviewed Osun scope requires exactly 30 LGA mappings under the approved Osun State.");
          }
          const mappingByFeatureId = new Map(lgaMappings.map(mapping => [mapping.featureId, mapping]));
          const mappedFeatureIds = new Set();
          const mappedCanonicalIds = new Set();
          const reviewerIds = new Set([stateMapping.reviewedByUserId]);
          const reviewedLgaPairs = [];

          for (const row of crosswalk.lgaRows) {
            const feature = featureByKey.get(`LGA:${row.source_feature_id}`);
            const canonicalLga = canonicalLgaByCode.get(row.canonical_code);
            const mapping = feature ? mappingByFeatureId.get(feature.id) : null;
            if (!feature || !canonicalLga || !mapping ||
                feature.sourceName !== row.source_name || feature.sourceCode !== row.source_code ||
                feature.parentSourceCode !== crosswalk.stateRow.source_code ||
                feature.validationStatus !== "STRUCTURE_VALIDATED" ||
                !validateServiceZoneBoundary(feature.geometry).valid ||
                sha256(stableStringify(feature.geometry)) !== feature.geometrySha256) {
              throw conflict("REVIEWED_OSUN_LGA_SOURCE_INVALID", `The source or canonical feature for ${row.source_name} is missing or inconsistent.`);
            }
            if (mapping.lgaId !== canonicalLga.id || mapping.stateId !== canonicalState.id ||
                !validReviewedMapping(mapping, feature, "LGA", canonicalLga, stateFeature)) {
              throw conflict("REVIEWED_OSUN_LGA_MAPPING_INVALID", `The approved mapping for ${row.source_name} does not match its canonical target, snapshot, reviewer, or evidence.`);
            }
            if (mappedFeatureIds.has(feature.id) || mappedCanonicalIds.has(canonicalLga.id)) {
              throw conflict("REVIEWED_OSUN_MAPPING_DUPLICATE", "Reviewed Osun source identities and canonical LGA targets must be unique.");
            }
            mappedFeatureIds.add(feature.id);
            mappedCanonicalIds.add(canonicalLga.id);
            reviewerIds.add(mapping.reviewedByUserId);
            reviewedLgaPairs.push({ feature, canonicalLga, mapping });
          }
          if (reviewedLgaPairs.length !== 30 || mappedFeatureIds.size !== 30 || mappedCanonicalIds.size !== 30) {
            throw conflict("REVIEWED_OSUN_MAPPING_INCOMPLETE", "All 30 Osun LGA mappings must be uniquely approved.");
          }
          const reviewers = await tx.user.findMany({
            where: { id: { in: [...reviewerIds] } },
            select: { id: true },
          });
          if (new Set(reviewers.map(reviewer => reviewer.id)).size !== reviewerIds.size) {
            throw conflict("REVIEWED_MAPPING_REVIEWER_NOT_FOUND", "One or more recorded mapping reviewers no longer resolve to a user identity.");
          }

          const existingScope = await tx.administrativeBoundaryOperationalScope.findUnique({
            where: { datasetId_stateId: { datasetId: dataset.id, stateId: canonicalState.id } },
          });
          const scopeMatches = existingScope &&
            existingScope.crosswalkSha256 === crosswalk.digest &&
            existingScope.canonicalSnapshotDigest === snapshot.digest &&
            existingScope.expectedLgaCount === 30;
          if (existingScope && !scopeMatches) {
            throw conflict("REVIEWED_SCOPE_EVIDENCE_CONFLICT", "An existing Osun scope record conflicts with the reviewed mappings. Controlled remediation is required.");
          }
          if (existingScope?.status === "ENABLED") {
            return {
              id: existingScope.id, stateCode, stateName: canonicalState.name,
              status: existingScope.status, crosswalkSha256: existingScope.crosswalkSha256,
              canonicalSnapshotKey: snapshot.key, canonicalSnapshotDigest: snapshot.digest,
              expectedLgaCount: 30, reviewedMappingsPreserved: true,
              nationalDatasetVerificationStatus: "PENDING", serviceZonesModified: false, idempotent: true,
            };
          }

          const scopeData = {
            status: "ENABLED",
            crosswalkSha256: crosswalk.digest,
            canonicalSnapshotDigest: snapshot.digest,
            expectedLgaCount: 30,
            reason,
            enabledByUserId: actor.id,
            enabledAt: new Date(),
            disabledAt: null,
          };
          const scope = existingScope
            ? await tx.administrativeBoundaryOperationalScope.update({
              where: { id: existingScope.id },
              data: scopeData,
            })
            : await tx.administrativeBoundaryOperationalScope.create({
              data: {
                datasetId: dataset.id,
                stateId: canonicalState.id,
                ...scopeData,
              },
            });
          const revision = await tx.administrativeBoundaryDataset.updateMany({
            where: {
              id: dataset.id,
              verificationRevision: dataset.verificationRevision,
              updatedAt: dataset.updatedAt,
              verificationStatus: "PENDING",
            },
            data: { verificationRevision: { increment: 1 } },
          });
          if (revision.count !== 1) {
            throw conflict("BOUNDARY_DATASET_CHANGED", "The source dataset changed while the reviewed Osun operational scope was being enabled.");
          }

          await writeOperationalAuditEvent(tx, {
            actorUserId: actor.id,
            entityType: "ADMIN_BOUNDARY_OPERATIONAL_SCOPE",
            entityId: scope.id,
            action: "NIGERIA_REVIEWED_OSUN_OPERATIONAL_SCOPE_ENABLED",
            reason,
            before: existingScope ? { status: existingScope.status, crosswalkSha256: existingScope.crosswalkSha256, canonicalSnapshotDigest: existingScope.canonicalSnapshotDigest } : null,
            after: {
              status: scope.status, stateId: scope.stateId, crosswalkSha256: scope.crosswalkSha256,
              canonicalSnapshotKey: snapshot.key, canonicalSnapshotDigest: snapshot.digest, expectedLgaCount: 30,
            },
            metadata: {
              datasetId: dataset.id,
              sourceVersion: dataset.sourceVersion,
              stateCode,
              stateName: canonicalState.name,
              reviewedStateMappingId: stateMapping.id,
              reviewedLgaMappingCount: reviewedLgaPairs.length,
              reviewerUserIds: [...reviewerIds],
              datasetVerificationRevision: dataset.verificationRevision + 1,
              mappingRowsRemainApprovedAndUnchanged: true,
              nationwideDatasetVerificationRemainsPending: true,
              otherStatesEnabled: false,
              serviceZonesModified: false,
              availabilityModified: false,
              tariffsModified: false,
            },
          });

          return {
            id: scope.id, stateCode, stateName: canonicalState.name,
            status: scope.status, datasetId: dataset.id, sourceVersion: dataset.sourceVersion,
            crosswalkSha256: scope.crosswalkSha256,
            canonicalSnapshotKey: snapshot.key, canonicalSnapshotDigest: snapshot.digest,
            expectedLgaCount: scope.expectedLgaCount,
            reviewedMappingsPreserved: true,
            nationalDatasetVerificationStatus: "PENDING",
            datasetVerificationRevision: dataset.verificationRevision + 1,
            serviceZonesModified: false, availabilityModified: false, tariffsModified: false,
            idempotent: false,
          };
        });
      } catch (error) {
        if (error?.code === "P2021" || error?.code === "P2022") {
          throw conflict("REVIEWED_SCOPE_SCHEMA_MIGRATION_REQUIRED", "Apply the administrative-boundary operational-scope migration before enabling reviewed Osun scope.");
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
