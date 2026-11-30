export function createServiceZonesAdminRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    list: () => prismaClient.serviceZone.findMany({
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      include: { state: { include: { country: true } }, lga: true, availability: true },
    }),
    listRoutePricingOptions: ({ serviceType }) => prismaClient.serviceZone.findMany({
      where: { state: { country: { code: "NG" } } },
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      select: {
        id: true, code: true, name: true, isActive: true, stateId: true, lgaId: true, boundaryGeoJson: true,
        state: {
          select: {
            id: true, code: true, name: true, isActive: true,
            country: { select: { isActive: true } },
          },
        },
        availability: {
          where: { serviceType },
          select: { serviceType: true, isEnabled: true, startsAt: true, endsAt: true },
        },
      },
    }),
    listReadiness: ({ serviceType, now }) => prismaClient.serviceZone.findMany({
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      include: {
        state: { include: { country: true } },
        lga: true,
        availability: { where: { serviceType } },
        coverage: { where: { serviceType, isEnabled: true }, select: { id: true } },
        pricingRules: {
          where: {
            serviceType, isActive: true, effectiveFrom: { lte: now },
            AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
          },
          select: { id: true },
        },
      },
    }),
    listGlobalPricingRules: ({ serviceType, now }) => prismaClient.pricingRule.findMany({
      where: {
        serviceZoneId: null, serviceType, isActive: true, effectiveFrom: { lte: now },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
      },
      select: { id: true },
    }),
    findEffectivePricingRules: ({ serviceZoneId, serviceType, now }) => prismaClient.pricingRule.findMany({
      where: {
        serviceType, isActive: true, effectiveFrom: { lte: now },
        AND: [
          { OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] },
          { OR: [{ serviceZoneId }, { serviceZoneId: null }] },
        ],
      },
      select: { id: true, serviceZoneId: true },
    }),
    listParcelRouteRatesForZones: ({ zoneIds }) => prismaClient.platformRouteRate.findMany({
      where: {
        serviceType: "PARCEL_DELIVERY",
        OR: [
          { originServiceZoneId: { in: zoneIds } },
          { destinationServiceZoneId: { in: zoneIds } },
        ],
      },
      select: {
        id: true, originServiceZoneId: true, destinationServiceZoneId: true,
        parcelCategory: true, minWeightGrams: true, maxWeightGrams: true,
        currency: true, status: true, effectiveFrom: true, effectiveUntil: true,
        publishedAt: true, version: true,
      },
      orderBy: [{ originServiceZoneId: "asc" }, { destinationServiceZoneId: "asc" }, { parcelCategory: "asc" }, { minWeightGrams: "asc" }],
    }),
    listParcelRouteAvailabilityForZones: ({ zoneIds }) => prismaClient.platformRouteAvailability.findMany({
      where: {
        serviceType: "PARCEL_DELIVERY",
        OR: [
          { originServiceZoneId: { in: zoneIds } },
          { destinationServiceZoneId: { in: zoneIds } },
        ],
      },
      select: {
        id: true, originServiceZoneId: true, destinationServiceZoneId: true,
        isEnabled: true, startsAt: true, endsAt: true,
      },
    }),
    listActiveZonesForService: ({ excludeZoneId, serviceType }) => prismaClient.serviceZone.findMany({
      where: { id: { not: excludeZoneId }, isActive: true },
      include: {
        state: { include: { country: true } },
        availability: { where: { serviceType } },
      },
    }),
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
      if (!dataset || dataset.verificationStatus !== "PENDING" || dataset.verifiedAt || dataset.verificationReportSha256 || !dataset.manifest?.provisionalOperational?.crosswalkSha256) return null;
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
      if (!dataset || dataset.verificationStatus !== "VERIFIED" || !dataset.verifiedAt || !dataset.verificationReportSha256) return null;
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
    findById: (id) => prismaClient.serviceZone.findUnique({
      where: { id },
      include: { state: { include: { country: true } }, lga: true, availability: true },
    }),
    create: (data) => prismaClient.serviceZone.create({ data }),
    update: (id, data) => prismaClient.serviceZone.update({ where: { id }, data }),
    upsertAvailability: (serviceZoneId, serviceType, data) =>
      prismaClient.serviceAvailability.upsert({
        where: { serviceZoneId_serviceType: { serviceZoneId, serviceType } },
        create: { serviceZoneId, serviceType, ...data },
        update: data,
      }),
  };
}
