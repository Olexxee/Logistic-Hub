const SOURCE_KEY = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";

export async function loadOperationalNigeriaAdministrativeBoundarySnapshot(prismaClient) {
  if (!prismaClient?.administrativeBoundaryDataset) {
    throw new TypeError("A Prisma client with administrative-boundary access is required.");
  }
  let dataset = await prismaClient.administrativeBoundaryDataset.findFirst({
    where: {
      sourceKey: SOURCE_KEY,
      verificationStatus: "VERIFIED",
      verifiedAt: { not: null },
      verificationReportSha256: { not: null },
    },
    orderBy: [{ verifiedAt: "desc" }, { createdAt: "desc" }],
  });
  let operationalScopes = [];
  if (!dataset) {
    const provisional = await prismaClient.administrativeBoundaryDataset.findFirst({
      where: { sourceKey: SOURCE_KEY, verificationStatus: "PENDING" },
      orderBy: [{ retrievedAt: "desc" }, { createdAt: "desc" }],
    });
    if (!provisional || !prismaClient.administrativeBoundaryOperationalScope?.findMany) return null;
    try {
      operationalScopes = await prismaClient.administrativeBoundaryOperationalScope.findMany({
        where: { datasetId: provisional.id, status: "ENABLED" },
        select: {
          id: true, datasetId: true, stateId: true, status: true,
          canonicalSnapshotDigest: true, crosswalkSha256: true,
          expectedLgaCount: true, enabledAt: true,
        },
        orderBy: { stateId: "asc" },
      });
    } catch (error) {
      // Deploying the API before the additive scope migration must preserve the
      // previous fail-closed behavior, not turn parcel validation into a 500.
      if (error?.code === "P2021" || error?.code === "P2022") return null;
      throw error;
    }
    if (!operationalScopes.length) return null;
    dataset = provisional;
  }

  const [features, stateMappings, lgaMappings, canonicalStates] = await Promise.all([
    prismaClient.administrativeBoundaryFeature.findMany({
      where: { datasetId: dataset.id },
      select: {
        id: true, datasetId: true, level: true, sourceFeatureId: true,
        sourceCode: true, parentSourceCode: true, geometry: true,
        sourceName: true, geometrySha256: true, validationStatus: true,
      },
    }),
    prismaClient.administrativeBoundaryStateMapping.findMany({
      where: { datasetId: dataset.id },
      select: {
        id: true, datasetId: true, featureId: true, featureLevel: true, stateId: true,
        reviewStatus: true, canonicalSnapshotKey: true, mappingMethod: true, evidence: true,
        reviewedByUserId: true, reviewedAt: true,
      },
    }),
    prismaClient.administrativeBoundaryLgaMapping.findMany({
      where: { datasetId: dataset.id },
      select: {
        id: true, datasetId: true, featureId: true, featureLevel: true, stateId: true, lgaId: true,
        reviewStatus: true, canonicalSnapshotKey: true, mappingMethod: true, evidence: true,
        reviewedByUserId: true, reviewedAt: true,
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
  return { dataset, features, stateMappings, lgaMappings, canonicalStates, operationalScopes };
}
