export function createGeographicIntelligenceRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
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
      if (!dataset || dataset.verificationStatus !== "VERIFIED" || !dataset.verifiedAt || !dataset.verificationReportSha256) return null;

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
    async findProvisionalNigeriaAdministrativeBoundarySnapshot() {
      const dataset = await prismaClient.administrativeBoundaryDataset.findFirst({
        where: {
          sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
          sourceVersion: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
          verificationStatus: "PENDING",
          verifiedAt: null,
          verificationReportSha256: null,
        },
        orderBy: [{ createdAt: "desc" }],
      });
      if (!dataset || dataset.verificationStatus !== "PENDING" || dataset.verifiedAt || dataset.verificationReportSha256 || !dataset.manifest?.provisionalOperational?.crosswalkSha256) return null;
      const [features, stateMappings, lgaMappings, canonicalStates] = await Promise.all([
        prismaClient.administrativeBoundaryFeature.findMany({
          where: { datasetId: dataset.id },
          select: {
            id: true, datasetId: true, level: true, sourceFeatureId: true,
            sourceName: true, sourceCode: true, parentSourceCode: true,
            geometry: true, geometrySha256: true, validationStatus: true,
          },
        }),
        prismaClient.administrativeBoundaryStateMapping.findMany({
          where: { datasetId: dataset.id },
          select: {
            id: true, datasetId: true, featureId: true, stateId: true,
            reviewStatus: true, canonicalSnapshotKey: true, mappingMethod: true, evidence: true,
          },
        }),
        prismaClient.administrativeBoundaryLgaMapping.findMany({
          where: { datasetId: dataset.id },
          select: {
            id: true, datasetId: true, featureId: true, stateId: true, lgaId: true,
            reviewStatus: true, canonicalSnapshotKey: true, mappingMethod: true, evidence: true,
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
