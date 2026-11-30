import { OSUN_PROVISIONAL_SCOPE } from "./nigeria-osun-provisional-operational-scope.js";

export function createGeographicIntelligenceRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async findOsunProvisionalAdministrativeBoundarySnapshot() {
      const dataset = await prismaClient.administrativeBoundaryDataset.findFirst({
        where: {
          sourceKey: OSUN_PROVISIONAL_SCOPE.sourceKey,
          sourceVersion: OSUN_PROVISIONAL_SCOPE.sourceVersion,
          verificationStatus: "PENDING",
        },
        orderBy: [{ retrievedAt: "desc" }, { createdAt: "desc" }],
      });
      if (!dataset) return null;
      const [features, canonicalStates] = await Promise.all([
        prismaClient.administrativeBoundaryFeature.findMany({
          where: { datasetId: dataset.id },
          select: {
            id: true, datasetId: true, level: true, sourceFeatureId: true, sourceName: true,
            sourceCode: true, parentSourceCode: true, geometry: true,
            geometrySha256: true, validationStatus: true,
          },
        }),
        prismaClient.state.findMany({
          where: { country: { code: "NG" } },
          select: {
            id: true, countryId: true, code: true, name: true, isActive: true,
            country: { select: { code: true } },
            lgas: { select: { id: true, stateId: true, code: true, name: true } },
          },
          orderBy: { id: "asc" },
        }),
      ]);
      return { dataset, features, canonicalStates };
    },
    async findVerifiedNigeriaAdministrativeBoundarySnapshot() {
      const dataset = await prismaClient.administrativeBoundaryDataset.findFirst({
        where: {
          sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
          verificationStatus: "VERIFIED",
          verifiedAt: { not: null },
          verificationReportSha256: { not: null },
        },
        orderBy: [{ verifiedAt: "desc" }, { createdAt: "desc" }],
      });
      if (!dataset) return null;

      const [features, stateMappings, lgaMappings, canonicalStates] = await Promise.all([
        prismaClient.administrativeBoundaryFeature.findMany({
          where: { datasetId: dataset.id },
          select: {
            id: true, datasetId: true, level: true, sourceFeatureId: true,
            sourceCode: true, parentSourceCode: true, geometry: true,
          },
        }),
        prismaClient.administrativeBoundaryStateMapping.findMany({
          where: { datasetId: dataset.id },
          select: {
            id: true, datasetId: true, featureId: true, stateId: true,
            reviewStatus: true, canonicalSnapshotKey: true,
          },
        }),
        prismaClient.administrativeBoundaryLgaMapping.findMany({
          where: { datasetId: dataset.id },
          select: {
            id: true, datasetId: true, featureId: true, stateId: true, lgaId: true,
            reviewStatus: true, canonicalSnapshotKey: true,
          },
        }),
        prismaClient.state.findMany({
          where: { country: { code: "NG" } },
          select: {
            id: true, countryId: true, code: true, name: true, isActive: true,
            country: { select: { code: true } },
            lgas: { select: { id: true, stateId: true, code: true, name: true } },
          },
          orderBy: { id: "asc" },
        }),
      ]);

      return { dataset, features, stateMappings, lgaMappings, canonicalStates };
    },
  };
}
