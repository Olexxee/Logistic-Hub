export function createServiceZonesAdminRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    list: () => prismaClient.serviceZone.findMany({
      orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
      include: { state: { include: { country: true } }, lga: true, availability: true },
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
    findActivationCandidates: ({ zoneId, now }) => prismaClient.serviceZone.findMany({
      where: { OR: [{ id: zoneId }, { isActive: true }] },
      include: {
        state: { include: { country: true } },
        availability: {
          where: {
            isEnabled: true,
            AND: [
              { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
              { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
            ],
          },
        },
        pricingRules: {
          where: {
            isActive: true,
            effectiveFrom: { lte: now },
            AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
          },
          select: { serviceType: true },
        },
      },
    }),
    listEffectiveGlobalPricingRules: ({ now }) => prismaClient.pricingRule.findMany({
      where: {
        serviceZoneId: null, isActive: true, effectiveFrom: { lte: now },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
      },
      select: { serviceType: true },
    }),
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
