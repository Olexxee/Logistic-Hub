export function createServiceZonesAdminRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    list: () => prismaClient.serviceZone.findMany({
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      include: {
        state: { include: { country: true, lgas: { orderBy: { name: "asc" }, select: { id: true, code: true, name: true } } } },
        availability: true,
        lgaAssociations: { orderBy: { lga: { name: "asc" } }, include: { lga: { select: { id: true, code: true, name: true } }, serviceAvailabilities: true } },
        pricingRules: { where: { serviceType: "PASSENGER_RIDE" }, orderBy: { version: "desc" } },
      },
    }),
    listRoutePricingOptions: ({ serviceType }) => prismaClient.serviceZone.findMany({
      where: { state: { country: { code: "NG" } } },
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      select: {
        id: true, code: true, name: true, isActive: true, stateId: true,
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
        state: { include: { country: true, lgas: { orderBy: { name: "asc" }, select: { id: true, code: true, name: true } } } },
        availability: { select: { serviceType: true, isEnabled: true, startsAt: true, endsAt: true } },
        coverage: { where: { isEnabled: true }, select: { id: true, serviceType: true } },
        lgaAssociations: {
          orderBy: { lga: { name: "asc" } },
          include: {
            lga: { select: { id: true, code: true, name: true } },
            serviceAvailabilities: { select: { serviceType: true, isEnabled: true, startsAt: true, endsAt: true } },
          },
        },
        pricingRules: {
          where: {
            isActive: true, effectiveFrom: { lte: now },
            AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
          },
          select: { id: true, serviceType: true },
        },
      },
    }),
    listGlobalPricingRules: ({ serviceTypes, now }) => prismaClient.pricingRule.findMany({
      where: {
        serviceZoneId: null, serviceType: { in: serviceTypes }, isActive: true, effectiveFrom: { lte: now },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
      },
      select: { id: true, serviceType: true },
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
    listCanonicalCorridorsForReadiness: ({ serviceType }) => prismaClient.geographicCorridor.findMany({
      where: { serviceType },
      include: {
        originEndpoint: {
          include: {
            state: { select: { id: true, code: true, name: true, isActive: true, country: { select: { isActive: true } } } },
            lga: { select: { id: true, code: true, name: true, stateId: true } },
          },
        },
        destinationEndpoint: {
          include: {
            state: { select: { id: true, code: true, name: true, isActive: true, country: { select: { isActive: true } } } },
            lga: { select: { id: true, code: true, name: true, stateId: true } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
    listCanonicalPlatformRouteRates: ({ corridorIds }) => corridorIds.length
      ? prismaClient.platformRouteRate.findMany({
        where: { geographicCorridorId: { in: corridorIds }, serviceType: "PARCEL_DELIVERY" },
        select: {
          id: true, geographicCorridorId: true, parcelCategory: true, minWeightGrams: true,
          maxWeightGrams: true, status: true, effectiveFrom: true, effectiveUntil: true,
          publishedAt: true, currency: true,
        },
      })
      : Promise.resolve([]),
    listCanonicalPlatformRouteAvailability: ({ corridorIds }) => corridorIds.length
      ? prismaClient.platformRouteAvailability.findMany({
        where: { geographicCorridorId: { in: corridorIds }, serviceType: "PARCEL_DELIVERY" },
        select: { id: true, geographicCorridorId: true, isEnabled: true, startsAt: true, endsAt: true },
      })
      : Promise.resolve([]),
    countZonesForState: ({ stateId }) => prismaClient.serviceZone.count({ where: { stateId } }),
    listActiveZonesForService: ({ excludeZoneId }) => prismaClient.serviceZone.findMany({
      where: { id: { not: excludeZoneId }, isActive: true },
      include: {
        state: { include: { country: true } },
        availability: true,
      },
    }),
    findById: (id) => prismaClient.serviceZone.findUnique({
      where: { id },
      include: { state: { include: { country: true, lgas: { orderBy: { name: "asc" }, select: { id: true, code: true, name: true } } } }, availability: true, pricingRules: { where: { serviceType: "PASSENGER_RIDE" }, orderBy: { version: "desc" } } },
    }),
    create: data => prismaClient.serviceZone.create({ data, include: { state: { include: { country: true, lgas: { orderBy: { name: "asc" }, select: { id: true, code: true, name: true } } } }, availability: true, pricingRules: { where: { serviceType: "PASSENGER_RIDE" }, orderBy: { version: "desc" } } } }),
    update: (id, { stateId, ...data }) => prismaClient.serviceZone.update({ where: { id }, data, include: { state: { include: { country: true, lgas: { orderBy: { name: "asc" }, select: { id: true, code: true, name: true } } } }, availability: true, pricingRules: { where: { serviceType: "PASSENGER_RIDE" }, orderBy: { version: "desc" } } } }),
    listLgaMemberships: serviceZoneId => prismaClient.serviceZoneLga.findMany({
      where: { serviceZoneId },
      orderBy: { lga: { name: "asc" } },
      include: {
        lga: { select: { id: true, code: true, name: true } },
        serviceAvailabilities: true,
      },
    }),
    findLgaMembership: (serviceZoneId, lgaId) => prismaClient.serviceZoneLga.findUnique({
      where: { serviceZoneId_lgaId: { serviceZoneId, lgaId } },
      include: {
        lga: { select: { id: true, code: true, name: true } },
        serviceAvailabilities: true,
      },
    }),
    upsertLgaMembership: (serviceZoneId, lgaId, stateId) =>
      prismaClient.serviceZoneLga.upsert({
        where: { serviceZoneId_lgaId: { serviceZoneId, lgaId } },
        create: { serviceZoneId, lgaId, stateId },
        update: {},
      }),
    upsertLgaServiceAvailability: (serviceZoneId, lgaId, serviceType, data) =>
      prismaClient.lgaServiceAvailability.upsert({
        where: { serviceZoneId_lgaId_serviceType: { serviceZoneId, lgaId, serviceType } },
        create: { serviceZoneId, lgaId, serviceType, ...data },
        update: data,
      }),
    upsertAvailability: (serviceZoneId, serviceType, data) =>
      prismaClient.serviceAvailability.upsert({
        where: { serviceZoneId_serviceType: { serviceZoneId, serviceType } },
        create: { serviceZoneId, serviceType, ...data },
        update: data,
      }),
    listRidePricingRules: serviceZoneId => prismaClient.pricingRule.findMany({
      where: { serviceZoneId, serviceType: "PASSENGER_RIDE" },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    }),
    deactivateRidePricingRules: serviceZoneId => prismaClient.pricingRule.updateMany({
      where: { serviceZoneId, serviceType: "PASSENGER_RIDE", isActive: true },
      data: { isActive: false },
    }),
    createRidePricingRule: data => prismaClient.pricingRule.create({ data }),
  };
}
