export function createServiceZonesDiagnosticsRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    listBoundaryDatasets: () => prismaClient.administrativeBoundaryDataset.findMany({
      where: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES" },
      orderBy: [{ createdAt: "desc" }],
      take: 5,
      select: {
        id: true,
        sourceKey: true,
        sourceVersion: true,
        verificationStatus: true,
        verifiedAt: true,
        verificationReportSha256: true,
        verificationRevision: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    async getDatasetInventory(datasetId) {
      const [features, stateMappings, lgaMappings] = await Promise.all([
        prismaClient.administrativeBoundaryFeature.findMany({
          where: { datasetId },
          select: { level: true, validationStatus: true },
        }),
        prismaClient.administrativeBoundaryStateMapping.findMany({
          where: { datasetId },
          select: { reviewStatus: true, canonicalSnapshotKey: true },
        }),
        prismaClient.administrativeBoundaryLgaMapping.findMany({
          where: { datasetId },
          select: { reviewStatus: true, canonicalSnapshotKey: true },
        }),
      ]);
      return { features, stateMappings, lgaMappings };
    },
    findRelevantZones: () => prismaClient.serviceZone.findMany({
      where: {
        OR: [
          { name: { contains: "Delyx", mode: "insensitive" } },
          { code: { contains: "Delyx", mode: "insensitive" } },
          { code: { in: ["NG-OS-IS", "OS-OS-OSU"] } },
          { name: { contains: "Emerson", mode: "insensitive" } },
          { code: { contains: "Emerson", mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
        lgaId: true,
        coverageScope: true,
        lgaAssociations: { include: { lga: { select: { id: true, code: true, name: true } } } },
        state: { select: { code: true, name: true, isActive: true, country: { select: { code: true, isActive: true } } } },
        lga: { select: { code: true, name: true } },
        availability: {
          where: { serviceType: "PARCEL_DELIVERY" },
          select: { isEnabled: true, startsAt: true, endsAt: true },
        },
      },
    }),
  };
}
