const effectiveWindowWhere = now => ({
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
  ],
});

export function createGeographicCorridorResolverRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma transaction client is required.");

  return {
    findState: stateId => prismaClient.state.findUnique({
      where: { id: stateId },
      select: {
        id: true,
        isActive: true,
        country: { select: { isActive: true } },
      },
    }),

    findLga: (lgaId, stateId) => prismaClient.lGA.findFirst({
      where: { id: lgaId, stateId },
      select: { id: true, stateId: true },
    }),

    findEffectiveServiceMemberships: (lgaId, stateId, serviceType, now) =>
      prismaClient.serviceZoneLga.findMany({
        where: {
          lgaId,
          stateId,
          serviceZone: { isActive: true, stateId },
          serviceAvailabilities: {
            some: {
              serviceType,
              isEnabled: true,
              ...effectiveWindowWhere(now),
            },
          },
        },
        select: { serviceZoneId: true, lgaId: true, stateId: true },
        orderBy: { serviceZoneId: "asc" },
      }),

    findEndpointByCanonicalKey: canonicalKey => prismaClient.geographicEndpoint.findUnique({
      where: { canonicalKey },
      select: {
        id: true,
        scope: true,
        stateId: true,
        lgaId: true,
        canonicalKey: true,
      },
    }),

    findDirectedCorridor: (originEndpointId, destinationEndpointId, serviceType) =>
      prismaClient.geographicCorridor.findUnique({
        where: {
          originEndpointId_destinationEndpointId_serviceType: {
            originEndpointId,
            destinationEndpointId,
            serviceType,
          },
        },
        select: {
          id: true,
          serviceType: true,
          isEnabled: true,
          startsAt: true,
          endsAt: true,
          allowsLgaFallback: true,
          policyVersion: true,
          originEndpoint: {
            select: { id: true, scope: true, stateId: true, lgaId: true },
          },
          destinationEndpoint: {
            select: { id: true, scope: true, stateId: true, lgaId: true },
          },
        },
      }),
  };
}
