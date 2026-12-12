import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "./nigeria-boundary-attestation.js";
import { verifyNigeriaCanonicalSnapshotContract } from "./nigeria-canonical-snapshot-contract.js";
import { validateNigeriaCrosswalkDecision } from "./nigeria-crosswalk-adjudication.js";

const conflict = (code, message) => Object.assign(new Error(message), { statusCode: 409, code });
const notFound = (code, message) => Object.assign(new Error(message), { statusCode: 404, code });
const badRequest = (code, message, details = []) => Object.assign(new Error(message), { statusCode: 400, code, details });

async function serializable(prisma, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(callback, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

const mappingSummary = row => row ? ({
  id: row.id,
  datasetId: row.datasetId,
  featureId: row.featureId,
  reviewStatus: row.reviewStatus,
  stateId: row.stateId,
  lgaId: row.lgaId ?? null,
  canonicalSnapshotKey: row.canonicalSnapshotKey,
  canonicalSnapshotDigest: row.evidence?.canonicalSnapshot?.digest ?? row.evidence?.canonicalSnapshotDigest ?? null,
  mappingMethod: row.mappingMethod,
  reviewedByUserId: row.reviewedByUserId,
  reviewedAt: row.reviewedAt,
}) : null;

export function createNigeriaBoundaryMappingReviewService({ prismaClient, digestCanonicalSnapshot = nigeriaCanonicalGeographySnapshotDigest }) {
  if (!prismaClient) throw new TypeError("A Prisma client is required.");

  return {
    async review({ actorUserId, level, input }) {
      if (!["STATE", "LGA"].includes(level)) throw badRequest("MAPPING_LEVEL_INVALID", "Mapping level must be STATE or LGA.");
      try {
        return await serializable(prismaClient, async tx => {
        const actor = await tx.user.findUnique({ where: { id: actorUserId }, select: { id: true, role: true, status: true } });
        if (!actor || actor.role !== "ADMIN" || actor.status !== "ACTIVE") {
          throw Object.assign(new Error("An active administrator is required to review administrative identity mappings."), { statusCode: 403, code: "ADMIN_REVIEWER_REQUIRED" });
        }

        const dataset = await tx.administrativeBoundaryDataset.findUnique({ where: { id: input.datasetId } });
        if (!dataset) throw notFound("BOUNDARY_DATASET_NOT_FOUND", "Administrative boundary dataset not found.");
        if (dataset.verificationStatus !== "PENDING") {
          throw conflict("BOUNDARY_DATASET_NOT_REVIEWABLE", "Only a pending boundary dataset can receive identity-mapping decisions.");
        }
        const feature = await tx.administrativeBoundaryFeature.findFirst({
          where: { id: input.featureId, datasetId: dataset.id, level },
        });
        if (!feature) throw notFound("BOUNDARY_SOURCE_FEATURE_NOT_FOUND", "Source feature does not exist in the selected dataset and level.");
        if (feature.validationStatus !== "STRUCTURE_VALIDATED") {
          throw conflict("BOUNDARY_SOURCE_FEATURE_NOT_VALIDATED", "Only structurally validated source features can be reviewed.");
        }

        if (Boolean(input.corroboratingDatasetId) !== Boolean(input.corroboratingFeatureId)) {
          throw badRequest("CORROBORATING_SOURCE_PAIR_REQUIRED", "Corroborating dataset and feature must be supplied together.");
        }
        const corroboratingDataset = input.corroboratingDatasetId
          ? await tx.administrativeBoundaryDataset.findUnique({ where: { id: input.corroboratingDatasetId } })
          : null;
        if (input.corroboratingDatasetId && !corroboratingDataset) {
          throw notFound("CORROBORATING_DATASET_NOT_FOUND", "Corroborating dataset not found.");
        }
        if (corroboratingDataset?.id === dataset.id) {
          throw badRequest("CROSS_SOURCE_DATASETS_MUST_BE_DISTINCT", "Corroborating evidence must come from a distinct dataset release.");
        }
        const corroboratingFeature = input.corroboratingFeatureId
          ? await tx.administrativeBoundaryFeature.findFirst({
            where: { id: input.corroboratingFeatureId, datasetId: corroboratingDataset?.id, level },
          })
          : null;
        if (input.corroboratingFeatureId && !corroboratingFeature) {
          throw notFound("CORROBORATING_SOURCE_FEATURE_NOT_FOUND", "Corroborating feature does not exist in the selected dataset and level.");
        }
        if (corroboratingFeature && corroboratingFeature.validationStatus !== "STRUCTURE_VALIDATED") {
          throw conflict("CORROBORATING_SOURCE_FEATURE_NOT_VALIDATED", "The corroborating source feature is not structurally validated.");
        }

        const canonicalStates = await tx.state.findMany({
          where: { country: { code: "NG" } },
          include: { country: true, lgas: true },
          orderBy: { id: "asc" },
        });
        const canonicalSnapshot = verifyNigeriaCanonicalSnapshotContract({
          canonicalStates,
          digestSnapshot: digestCanonicalSnapshot,
        });
        const canonicalSnapshotKey = canonicalSnapshot.key;
        const canonicalSnapshotDigest = canonicalSnapshot.digest;
        const sourceParentFeatures = level === "LGA"
          ? await tx.administrativeBoundaryFeature.findMany({
            where: { datasetId: dataset.id, level: "STATE", sourceCode: feature.parentSourceCode },
            take: 2,
          })
          : [];
        if (level === "LGA" && sourceParentFeatures.length !== 1) {
          throw conflict("LGA_PARENT_STATE_FEATURE_AMBIGUOUS", "LGA mapping requires exactly one source parent-State feature.");
        }
        const sourceParentFeature = sourceParentFeatures[0] ?? null;
        const corroboratingParentFeatures = level === "LGA" && corroboratingFeature
          ? await tx.administrativeBoundaryFeature.findMany({
            where: { datasetId: corroboratingDataset.id, level: "STATE", sourceCode: corroboratingFeature.parentSourceCode },
            take: 2,
          })
          : [];
        if (level === "LGA" && corroboratingFeature && corroboratingParentFeatures.length !== 1) {
          throw conflict("CORROBORATING_PARENT_STATE_FEATURE_AMBIGUOUS", "Corroborating LGA requires exactly one source parent-State feature.");
        }
        const now = new Date();
        const reviewStatus = input.reviewStatus;
        const decision = {
          schemaVersion: 1,
          level,
          classification: input.classification,
          source: {
            datasetKey: dataset.sourceKey,
            featureId: feature.sourceFeatureId,
            code: feature.sourceCode ?? "",
            name: feature.sourceName,
            ...(level === "LGA" ? {
              parentFeatureId: sourceParentFeature.sourceFeatureId,
              parentCode: feature.parentSourceCode ?? "",
              parentName: feature.parentSourceName ?? "",
            } : {}),
          },
          ...(corroboratingFeature ? {
            corroboratingSource: {
              datasetKey: corroboratingDataset.sourceKey,
              featureId: corroboratingFeature.sourceFeatureId,
              code: corroboratingFeature.sourceCode ?? "",
              name: corroboratingFeature.sourceName,
              ...(level === "LGA" ? {
                parentFeatureId: corroboratingParentFeatures[0].sourceFeatureId,
                parentCode: corroboratingFeature.parentSourceCode ?? "",
                parentName: corroboratingFeature.parentSourceName ?? "",
              } : {}),
            },
          } : {}),
          canonical: {},
          nameVariants: input.nameVariants ?? [],
          spatialAssessment: input.spatialAssessment,
          evidence: input.evidence,
          ...(input.statutoryChange ? { statutoryChange: input.statutoryChange } : {}),
          decision: {
            status: reviewStatus,
            reviewerUserId: actor.id,
            reviewedAt: now.toISOString(),
            rationale: input.rationale,
            spatialConflictDisposition: input.spatialConflictDisposition ?? null,
          },
        };

        let stateId;
        let lgaId = null;
        let canonicalState = null;
        let canonicalLga = null;
        if (level === "STATE") {
          canonicalState = await tx.state.findUnique({ where: { id: input.stateId }, include: { country: true } });
          if (!canonicalState) throw notFound("CANONICAL_STATE_NOT_FOUND", "Canonical State not found.");
          if (canonicalState.country?.code !== "NG") {
            throw conflict("CANONICAL_STATE_OUTSIDE_NIGERIA", "Nigeria boundary mappings can target only canonical States in Nigeria.");
          }
          stateId = canonicalState.id;
          decision.canonical = { stateId, stateName: canonicalState.name };
        } else {
          canonicalLga = await tx.lGA.findUnique({ where: { id: input.lgaId }, include: { state: { include: { country: true } } } });
          if (!canonicalLga) throw notFound("CANONICAL_LGA_NOT_FOUND", "Canonical LGA not found.");
          canonicalState = canonicalLga.state;
          if (canonicalState?.country?.code !== "NG") {
            throw conflict("CANONICAL_LGA_OUTSIDE_NIGERIA", "Nigeria boundary mappings can target only canonical LGAs in Nigeria.");
          }
          stateId = canonicalState.id;
          lgaId = canonicalLga.id;
          decision.canonical = {
            stateId,
            stateName: canonicalState.name,
            parentStateId: stateId,
            lgaId,
            lgaName: canonicalLga.name,
          };

          if (reviewStatus === "APPROVED") {
            const parentMapping = await tx.administrativeBoundaryStateMapping.findUnique({
              where: { datasetId_featureId: { datasetId: dataset.id, featureId: sourceParentFeature.id } },
            });
            if (!parentMapping || parentMapping.reviewStatus !== "APPROVED" || parentMapping.stateId !== stateId) {
              throw conflict("LGA_PARENT_STATE_MAPPING_NOT_APPROVED", "LGA mapping requires an approved source parent-State mapping to the same canonical State.");
            }
            if (corroboratingFeature) {
              const corroboratingParentMapping = await tx.administrativeBoundaryStateMapping.findUnique({
                where: { datasetId_featureId: { datasetId: corroboratingDataset.id, featureId: corroboratingParentFeatures[0].id } },
              });
              if (!corroboratingParentMapping || corroboratingParentMapping.reviewStatus !== "APPROVED" || corroboratingParentMapping.stateId !== stateId) {
                throw conflict("CORROBORATING_LGA_PARENT_STATE_MAPPING_NOT_APPROVED", "LGA approval requires the corroborating source parent-State mapping to resolve to the same canonical State.");
              }
            }
          }
        }

        const validation = validateNigeriaCrosswalkDecision(decision);
        if (validation.findings.length) {
          throw badRequest("CROSSWALK_DECISION_INVALID", "The supplied adjudication decision does not satisfy the existing crosswalk contract.", validation.findings);
        }

        const existing = level === "STATE"
          ? await tx.administrativeBoundaryStateMapping.findUnique({ where: { datasetId_featureId: { datasetId: dataset.id, featureId: feature.id } } })
          : await tx.administrativeBoundaryLgaMapping.findUnique({ where: { datasetId_featureId: { datasetId: dataset.id, featureId: feature.id } } });
        if (existing && existing.reviewStatus !== "PENDING") {
          throw conflict("MAPPING_ALREADY_REVIEWED", "A final mapping decision already exists. Re-review requires a separate controlled supersession workflow.");
        }

        if (reviewStatus === "APPROVED") {
          const targetConflict = level === "STATE"
            ? await tx.administrativeBoundaryStateMapping.findFirst({ where: { datasetId: dataset.id, stateId, featureId: { not: feature.id } } })
            : await tx.administrativeBoundaryLgaMapping.findFirst({ where: { datasetId: dataset.id, lgaId, featureId: { not: feature.id } } });
          if (targetConflict) throw conflict("CANONICAL_TARGET_ALREADY_MAPPED", "The canonical target is already assigned to another source feature in this dataset.");
        }

        const data = {
          datasetId: dataset.id,
          featureId: feature.id,
          ...(level === "STATE" ? { stateId } : { stateId, lgaId }),
          canonicalSnapshotKey,
          reviewStatus,
          mappingMethod: input.classification,
          evidence: {
            sourceCandidateEvidence: existing?.evidence ?? null,
            canonicalSnapshot: { key: canonicalSnapshotKey, digest: canonicalSnapshotDigest },
            adjudicationSchemaVersion: 1,
            corroboratingDatasetId: corroboratingDataset?.id ?? null,
            corroboratingFeatureId: corroboratingFeature?.id ?? null,
            decision,
          },
          reviewedByUserId: actor.id,
          reviewedAt: now,
        };

        const before = mappingSummary(existing);
        const revision = await tx.administrativeBoundaryDataset.updateMany({
          where: { id: dataset.id, verificationRevision: dataset.verificationRevision, verificationStatus: "PENDING" },
          data: { verificationRevision: { increment: 1 } },
        });
        if (revision.count !== 1) throw conflict("BOUNDARY_DATASET_CHANGED", "The boundary dataset changed during review. Reload and retry.");

        const saved = reviewStatus === "REJECTED"
          ? { id: existing?.id ?? feature.id, ...data }
          : level === "STATE"
            ? existing
              ? await tx.administrativeBoundaryStateMapping.update({ where: { id: existing.id }, data })
              : await tx.administrativeBoundaryStateMapping.create({ data })
            : existing
              ? await tx.administrativeBoundaryLgaMapping.update({ where: { id: existing.id }, data })
              : await tx.administrativeBoundaryLgaMapping.create({ data });

        await writeOperationalAuditEvent(tx, {
          actorUserId: actor.id,
          entityType: level === "STATE" ? "ADMIN_BOUNDARY_STATE_MAPPING" : "ADMIN_BOUNDARY_LGA_MAPPING",
          entityId: saved.id,
          action: `NIGERIA_BOUNDARY_${level}_MAPPING_${reviewStatus}`,
          reason: input.rationale,
          before,
          after: mappingSummary(saved),
          metadata: {
            datasetId: dataset.id,
            sourceFeatureId: feature.sourceFeatureId,
            sourceFeatureRecordId: feature.id,
            canonicalStateId: stateId,
            canonicalLgaId: lgaId,
            canonicalSnapshotKey,
            canonicalSnapshotDigest,
            adjudication: decision,
          },
        });

        if (reviewStatus === "REJECTED" && existing) {
          if (level === "STATE") {
            await tx.administrativeBoundaryStateMapping.delete({ where: { id: existing.id } });
          } else {
            await tx.administrativeBoundaryLgaMapping.delete({ where: { id: existing.id } });
          }
        }

        const currentDataset = await tx.administrativeBoundaryDataset.findUnique({
          where: { id: dataset.id },
          select: { verificationRevision: true },
        });
        return {
          mapping: mappingSummary(saved),
          persisted: reviewStatus === "APPROVED",
          canonicalSnapshotKey,
          canonicalSnapshotDigest,
          datasetVerificationRevision: currentDataset?.verificationRevision ?? dataset.verificationRevision + 1,
        };
        });
      } catch (error) {
        if (error?.code === "P2002") {
          throw conflict("MAPPING_UNIQUENESS_CONFLICT", "Another review assigned this source feature or canonical target concurrently. Reload the mapping report.");
        }
        throw error;
      }
    },
  };
}
