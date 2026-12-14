import { loadOperationalNigeriaAdministrativeBoundarySnapshot } from "./nigeria-administrative-snapshot.repository.js";

export function createServiceZonesAdminRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    list: () => prismaClient.serviceZone.findMany({
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      include: { state: { include: { country: true, lgas: { orderBy: { name: "asc" }, select: { id: true, code: true, name: true } } } }, lga: true, lgaAssociations: { include: { lga: true } }, availability: true },
    }),
    listRoutePricingOptions: ({ serviceType }) => prismaClient.serviceZone.findMany({
      where: { state: { country: { code: "NG" } } },
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      select: {
        id: true, code: true, name: true, isActive: true, stateId: true, lgaId: true, coverageScope: true, boundaryGeoJson: true, lgaAssociations: { include: { lga: { select: { id: true, code: true, name: true } } } },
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
        lga: true,
        lgaAssociations: { include: { lga: true } },
        availability: { select: { serviceType: true, isEnabled: true, startsAt: true, endsAt: true } },
        coverage: { where: { isEnabled: true }, select: { id: true, serviceType: true } },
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
        lga: true,
        lgaAssociations: { include: { lga: true } },
        availability: { where: { serviceType } },
      },
    }),
    findVerifiedNigeriaAdministrativeBoundarySnapshot: () => loadOperationalNigeriaAdministrativeBoundarySnapshot(prismaClient),
    findById: (id) => prismaClient.serviceZone.findUnique({
      where: { id },
      include: { state: { include: { country: true } }, lga: true, lgaAssociations: { include: { lga: true } }, availability: true },
    }),
    create: ({ lgaIds, ...data }) => prismaClient.serviceZone.create({ data: { ...data, ...(lgaIds ? { lgaAssociations: { create: lgaIds.map(lgaId => ({ lgaId, stateId: data.stateId })) } } : {}) }, include: { state: { include: { country: true } }, lga: true, lgaAssociations: { include: { lga: true } }, availability: true } }),
    update: (id, { lgaIds, stateId, ...data }) => prismaClient.serviceZone.update({ where: { id }, data: { ...data, ...(lgaIds ? { lgaAssociations: { deleteMany: {}, create: lgaIds.map(lgaId => ({ lgaId, stateId })) } } : {}) }, include: { state: { include: { country: true } }, lga: true, lgaAssociations: { include: { lga: true } }, availability: true } }),
    upsertAvailability: (serviceZoneId, serviceType, data) =>
      prismaClient.serviceAvailability.upsert({
        where: { serviceZoneId_serviceType: { serviceZoneId, serviceType } },
        create: { serviceZoneId, serviceType, ...data },
        update: data,
      }),
  };
}
