import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { prisma as defaultPrisma } from "../../db/prisma.js";
import { prepareNigeriaBoundaryImport } from "./nigeria-boundary-import.js";
import { NIGERIA_PROVISIONAL_SOURCE_VERSION } from "./nigeria-administrative-coordinate-resolution.js";
import {
  buildNigeriaBoundaryAttestationReport,
  nigeriaBoundaryAttestationReportDigest,
  nigeriaCanonicalGeographySnapshotDigest,
} from "./nigeria-boundary-attestation.js";

const SOURCE_KEY = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const DATA_DIRECTORY = resolve(process.cwd(), "data/reference/nigeria");
const conflict = (code, message) => Object.assign(new Error(message), { statusCode: 409, code });
const notFound = (code, message) => Object.assign(new Error(message), { statusCode: 404, code });
const unavailable = (code, message) => Object.assign(new Error(message), { statusCode: 503, code });
const reportCacheByClient = new WeakMap();
let sourceReleasePromise;

async function loadSourceRelease() {
  if (sourceReleasePromise) return sourceReleasePromise;
  sourceReleasePromise = (async () => {
    try {
      const [statesRaw, lgasRaw, manifestRaw] = await Promise.all([
      readFile(resolve(DATA_DIRECTORY, "grid3-nigeria-states.geojson"), "utf8"),
      readFile(resolve(DATA_DIRECTORY, "grid3-nigeria-lgas.geojson"), "utf8"),
      readFile(resolve(DATA_DIRECTORY, "manifest.json"), "utf8"),
    ]);
      const manifest = JSON.parse(manifestRaw);
      return prepareNigeriaBoundaryImport({ statesRaw, lgasRaw, manifest });
    } catch (error) {
      throw unavailable(
      "BOUNDARY_SOURCE_RELEASE_UNAVAILABLE",
        `The pinned Nigerian boundary source release is unavailable or failed integrity validation: ${error.message}`,
      );
    }
  })();
  try {
    return await sourceReleasePromise;
  } catch (error) {
    sourceReleasePromise = undefined;
    throw error;
  }
}

async function loadReportCacheContext(client, sourceRelease) {
  const dataset = await client.administrativeBoundaryDataset.findUnique({
    where: {
      sourceKey_sourceVersion: {
        sourceKey: SOURCE_KEY,
        sourceVersion: sourceRelease.dataset.sourceVersion,
      },
    },
  });
  if (!dataset) throw notFound("BOUNDARY_DATASET_NOT_FOUND", "The exact pinned GRID3 release has not been imported.");
  const canonicalStates = await client.state.findMany({
    where: { country: { code: "NG" } },
    include: { lgas: true, country: { select: { code: true } } },
    orderBy: { id: "asc" },
  });
  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  return {
    dataset,
    canonicalStates,
    cacheKey: `${dataset.id}:${dataset.sourceVersion}:${dataset.verificationRevision}:${dataset.verificationStatus}:${canonicalSnapshotDigest}`,
  };
}

async function readReportContext(client, sourceRelease, cacheContext = null) {
  const dataset = cacheContext?.dataset ?? await client.administrativeBoundaryDataset.findUnique({
    where: {
      sourceKey_sourceVersion: {
        sourceKey: SOURCE_KEY,
        sourceVersion: sourceRelease.dataset.sourceVersion,
      },
    },
  });
  if (!dataset) throw notFound("BOUNDARY_DATASET_NOT_FOUND", "The exact pinned GRID3 release has not been imported.");
  const [features, stateMappings, lgaMappings, canonicalStates] = await Promise.all([
    client.administrativeBoundaryFeature.findMany({ where: { datasetId: dataset.id } }),
    client.administrativeBoundaryStateMapping.findMany({ where: { datasetId: dataset.id } }),
    client.administrativeBoundaryLgaMapping.findMany({ where: { datasetId: dataset.id } }),
    cacheContext?.canonicalStates ? Promise.resolve(cacheContext.canonicalStates) : client.state.findMany({
      where: { country: { code: "NG" } },
      include: { lgas: true, country: { select: { code: true } } },
      orderBy: { id: "asc" },
    }),
  ]);
  const canonicalLgas = canonicalStates.flatMap(state => state.lgas);
  const expectedCanonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const report = buildNigeriaBoundaryAttestationReport({
    dataset, features, sourceFeatures: sourceRelease.features,
    stateMappings, lgaMappings, canonicalStates, canonicalLgas,
    expectedCanonicalSnapshotKey,
  });
  return { dataset, report, reportSha256: nigeriaBoundaryAttestationReportDigest(report) };
}

async function loadFastOverview(client) {
  const sourceVersion = NIGERIA_PROVISIONAL_SOURCE_VERSION;
  const dataset = await client.administrativeBoundaryDataset.findUnique({
    where: { sourceKey_sourceVersion: { sourceKey: SOURCE_KEY, sourceVersion } },
    select: {
      id: true, sourceKey: true, sourceVersion: true, verificationStatus: true,
      verificationRevision: true, verificationReportSha256: true,
      verificationCanonicalSnapshotDigest: true, verifiedAt: true, retrievedAt: true,
      license: true, attribution: true,
    },
  });
  const canonicalStates = await client.state.findMany({
    where: { country: { code: "NG" } },
    select: {
      id: true, code: true, name: true, isActive: true,
      _count: { select: { lgas: true } },
    },
    orderBy: { id: "asc" },
  });
  if (!dataset) {
    return {
      source: { sourceKey: SOURCE_KEY, sourceVersion },
      dataset: null,
      counts: {
        sourceFeatures: { total: 0, states: 0, lgas: 0, structureValidated: 0 },
        stateMappings: { total: 0, byStatus: {} },
        lgaMappings: { total: 0, byStatus: {} },
        canonicalGeography: {
          states: canonicalStates.length,
          lgas: canonicalStates.reduce((total, state) => total + state._count.lgas, 0),
        },
      },
      osun: {
        statePresent: canonicalStates.some(state => state.code === "NG-OS"),
        canonicalLgaCount: canonicalStates.find(state => state.code === "NG-OS")?._count.lgas ?? 0,
        sourceStateFeatureCount: 0, sourceLgaFeatureCount: 0,
        stateMappingCount: 0, pendingStateMappings: 0, lgaMappingCount: 0, pendingLgaMappings: 0,
        operationalScopeStatus: null,
      },
      operationalScopes: [],
      provisionalOsunEligible: false,
      assessedAt: new Date().toISOString(),
    };
  }

  const [featureGroups, stateMappingGroups, lgaMappingGroups, operationalScopes,
    osunSourceStateFeatureCount, osunSourceLgaFeatureCount] = await Promise.all([
    client.administrativeBoundaryFeature.groupBy({
      by: ["level", "validationStatus"], where: { datasetId: dataset.id }, _count: { _all: true },
    }),
    client.administrativeBoundaryStateMapping.groupBy({
      by: ["reviewStatus", "stateId"], where: { datasetId: dataset.id }, _count: { _all: true },
    }),
    client.administrativeBoundaryLgaMapping.groupBy({
      by: ["reviewStatus", "stateId"], where: { datasetId: dataset.id }, _count: { _all: true },
    }),
    client.administrativeBoundaryOperationalScope.findMany({
      where: { datasetId: dataset.id },
      select: {
        id: true, stateId: true, status: true, crosswalkSha256: true,
        canonicalSnapshotDigest: true, expectedLgaCount: true, enabledAt: true,
        disabledAt: true, state: { select: { code: true, name: true } },
      },
      orderBy: [{ state: { code: "asc" } }],
    }),
    client.administrativeBoundaryFeature.count({
      where: { datasetId: dataset.id, level: "STATE", sourceName: "Osun" },
    }),
    client.administrativeBoundaryFeature.count({
      where: { datasetId: dataset.id, level: "LGA", parentSourceName: "Osun" },
    }),
  ]);

  const countGroups = groups => groups.reduce((total, group) => total + group._count._all, 0);
  const byStatus = groups => groups.reduce((result, group) => {
    result[group.reviewStatus] = (result[group.reviewStatus] ?? 0) + group._count._all;
    return result;
  }, {});
  const osunStateMappingGroups = stateMappingGroups
    .filter(group => group.stateId === canonicalStates.find(state => state.code === "NG-OS")?.id);
  const stateMappingCount = countGroups(osunStateMappingGroups);
  const pendingOsunStateMappings = osunStateMappingGroups
    .filter(group => group.reviewStatus === "PENDING")
    .reduce((total, group) => total + group._count._all, 0);
  const osunLgaMappingGroups = lgaMappingGroups
    .filter(group => group.stateId === canonicalStates.find(state => state.code === "NG-OS")?.id);
  const osunLgaMappingCount = countGroups(osunLgaMappingGroups);
  const pendingOsunLgaMappings = osunLgaMappingGroups
    .filter(group => group.reviewStatus === "PENDING")
    .reduce((total, group) => total + group._count._all, 0);
  const osunState = canonicalStates.find(state => state.code === "NG-OS");
  const sourceFeatureTotal = countGroups(featureGroups);
  const structureValidated = featureGroups
    .filter(group => group.validationStatus === "STRUCTURE_VALIDATED")
    .reduce((total, group) => total + group._count._all, 0);
  const operationalScope = operationalScopes.find(scope => scope.state.code === "NG-OS") ?? null;
  const provisionalOsunEligible = dataset.sourceKey === SOURCE_KEY &&
    dataset.sourceVersion === sourceVersion &&
    dataset.verificationStatus === "PENDING" &&
    !dataset.verifiedAt &&
    !dataset.verificationReportSha256 &&
    Boolean(osunState) &&
    osunState._count.lgas === 30 &&
    osunSourceStateFeatureCount === 1 &&
    osunSourceLgaFeatureCount === 30 &&
    osunStateMappingGroups.every(group => group.reviewStatus === "PENDING") &&
    osunLgaMappingGroups.every(group => group.reviewStatus === "PENDING");

  return {
    source: { sourceKey: SOURCE_KEY, sourceVersion },
    dataset,
    counts: {
      sourceFeatures: {
        total: sourceFeatureTotal,
        states: featureGroups.filter(group => group.level === "STATE").reduce((total, group) => total + group._count._all, 0),
        lgas: featureGroups.filter(group => group.level === "LGA").reduce((total, group) => total + group._count._all, 0),
        structureValidated,
      },
      stateMappings: { total: countGroups(stateMappingGroups), byStatus: byStatus(stateMappingGroups) },
      lgaMappings: { total: countGroups(lgaMappingGroups), byStatus: byStatus(lgaMappingGroups) },
      canonicalGeography: {
        states: canonicalStates.length,
        lgas: canonicalStates.reduce((total, state) => total + state._count.lgas, 0),
      },
    },
    osun: {
      statePresent: Boolean(osunState),
      canonicalLgaCount: osunState?._count.lgas ?? 0,
      sourceStateFeatureCount: osunSourceStateFeatureCount,
      sourceLgaFeatureCount: osunSourceLgaFeatureCount,
      stateMappingCount,
      pendingStateMappings: pendingOsunStateMappings,
      lgaMappingCount: osunLgaMappingCount,
      pendingLgaMappings: pendingOsunLgaMappings,
      operationalScopeStatus: operationalScope?.status ?? null,
    },
    operationalScopes,
    provisionalOsunEligible,
    assessedAt: new Date().toISOString(),
  };
}

async function serializable(client, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await client.$transaction(callback, { isolationLevel: "Serializable", timeout: 15000 });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export function createNigeriaBoundaryAttestationService({ prismaClient = defaultPrisma, sourceReleaseLoader = loadSourceRelease } = {}) {
  if (!prismaClient) throw new TypeError("A Prisma client is required.");
  return {
    async getOverview() {
      return loadFastOverview(prismaClient);
    },

    async getReport() {
      const sourceRelease = await sourceReleaseLoader();
      const cacheContext = await loadReportCacheContext(prismaClient, sourceRelease);
      const cached = reportCacheByClient.get(prismaClient);
      if (cached?.cacheKey === cacheContext.cacheKey) {
        return {
          report: { ...cached.report, generatedAt: new Date().toISOString() },
          reportSha256: cached.reportSha256,
          approvalAllowed: cached.report.outcome === "READY_FOR_HUMAN_ATTESTATION"
            && cacheContext.dataset.verificationStatus === "PENDING",
        };
      }
      const context = await readReportContext(prismaClient, sourceRelease, cacheContext);
      reportCacheByClient.set(prismaClient, {
        cacheKey: cacheContext.cacheKey,
        report: context.report,
        reportSha256: context.reportSha256,
      });
      return {
        report: context.report,
        reportSha256: context.reportSha256,
        approvalAllowed: context.report.outcome === "READY_FOR_HUMAN_ATTESTATION"
          && context.dataset.verificationStatus === "PENDING",
      };
    },

    async attest({ actorUserId, reportSha256 }) {
      const sourceRelease = await sourceReleaseLoader();
      const current = await readReportContext(prismaClient, sourceRelease);
      if (reportSha256 !== current.reportSha256) {
        throw conflict("ATTESTATION_REPORT_STALE", "The supplied report digest does not match the current dataset, mapping and canonical geography snapshot. Reload and review the report.");
      }
      if (current.report.outcome !== "READY_FOR_HUMAN_ATTESTATION") {
        throw conflict("BOUNDARY_DATASET_REVIEW_REQUIRED", "The dataset has unresolved attestation findings and cannot be verified.");
      }
      if (current.dataset.verificationStatus !== "PENDING") {
        throw conflict("BOUNDARY_DATASET_NOT_PENDING", "Only a pending boundary dataset can be attested.");
      }

      return serializable(prismaClient, async tx => {
        const reviewer = await tx.user.findFirst({
          where: { id: actorUserId, role: "ADMIN", status: "ACTIVE" },
          select: { id: true },
        });
        if (!reviewer) {
          throw Object.assign(new Error("An active administrator is required to attest a boundary dataset."), {
            statusCode: 403, code: "ADMIN_ATTESTER_REQUIRED",
          });
        }

        const fresh = await readReportContext(tx, sourceRelease);
        if (fresh.reportSha256 !== reportSha256) {
          throw conflict("ATTESTATION_REPORT_STALE", "The dataset, identity mappings or canonical geography changed after report review. Reload and review the report.");
        }
        if (fresh.report.outcome !== "READY_FOR_HUMAN_ATTESTATION") {
          throw conflict("BOUNDARY_DATASET_REVIEW_REQUIRED", "The dataset has unresolved attestation findings and cannot be verified.");
        }
        if (fresh.dataset.verificationStatus !== "PENDING") {
          throw conflict("BOUNDARY_DATASET_NOT_PENDING", "Only a pending boundary dataset can be attested.");
        }

        const now = new Date();
        const result = await tx.administrativeBoundaryDataset.updateMany({
          where: {
            id: fresh.dataset.id,
            sourceVersion: fresh.dataset.sourceVersion,
            verificationRevision: fresh.dataset.verificationRevision,
            verificationStatus: "PENDING",
          },
          data: {
            verificationStatus: "VERIFIED",
            verificationReportSha256: reportSha256,
            verificationCanonicalSnapshotDigest: fresh.report.canonicalSnapshotDigest,
            verifiedAt: now,
            verifiedByUserId: reviewer.id,
            verificationRevision: { increment: 1 },
          },
        });
        if (result.count !== 1) {
          throw conflict("BOUNDARY_DATASET_CHANGED", "The dataset changed during attestation. Reload and review the report.");
        }

        await writeOperationalAuditEvent(tx, {
          actorUserId: reviewer.id,
          entityType: "ADMIN_BOUNDARY_DATASET",
          entityId: fresh.dataset.id,
          action: "NIGERIA_BOUNDARY_DATASET_ATTESTED",
          reason: "Human attestation of the pinned GRID3 Nigeria administrative-boundary release.",
          before: {
            verificationStatus: fresh.dataset.verificationStatus,
            verificationRevision: fresh.dataset.verificationRevision,
            verificationReportSha256: fresh.dataset.verificationReportSha256,
            verificationCanonicalSnapshotDigest: fresh.dataset.verificationCanonicalSnapshotDigest,
          },
          after: {
            verificationStatus: "VERIFIED",
            verificationRevision: fresh.dataset.verificationRevision + 1,
            verificationReportSha256: reportSha256,
            verificationCanonicalSnapshotDigest: fresh.report.canonicalSnapshotDigest,
            verifiedAt: now,
            verifiedByUserId: reviewer.id,
          },
          metadata: {
            sourceKey: fresh.dataset.sourceKey,
            sourceVersion: fresh.dataset.sourceVersion,
            reportSha256,
            canonicalSnapshotDigest: fresh.report.canonicalSnapshotDigest,
            datasetDigest: fresh.report.datasetDigest,
            featureCounts: fresh.report.counts,
            legalBoundaryStatus: "NOT_CERTIFIED",
            serviceZonesModified: false,
          },
        });

        return {
          datasetId: fresh.dataset.id,
          sourceVersion: fresh.dataset.sourceVersion,
          verificationStatus: "VERIFIED",
          verificationReportSha256: reportSha256,
          verificationCanonicalSnapshotDigest: fresh.report.canonicalSnapshotDigest,
          verifiedAt: now,
          verifiedByUserId: reviewer.id,
          serviceZonesModified: false,
        };
      });
    },
  };
}
