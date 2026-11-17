const activeParcelAvailability = (now) => ({
  serviceType: "PARCEL_DELIVERY",
  isEnabled: true,
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
  ],
});

function serializeOperationalHubPoint(point) {
  return {
    id: point.id,
    name: point.name,
    address: point.address,
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    openingHours: point.openingHours,
    acceptedParcelTypes: point.acceptedParcelTypes,
    serviceZone: {
      id: point.serviceZone.id,
      code: point.serviceZone.code,
      name: point.serviceZone.name,
      lga: point.serviceZone.lga?.name ?? null,
      state: {
        code: point.serviceZone.state.code,
        name: point.serviceZone.state.name,
        countryCode: point.serviceZone.state.country.code,
        countryName: point.serviceZone.state.country.name,
      },
    },
  };
}

function serializeDiscoverableHubPoint(point) {
  return {
    ...serializeOperationalHubPoint(point),
    publicService: {
      acceptsDropOff: point.publicServices[0].acceptsDropOff,
      supportsCollection: point.publicServices[0].supportsCollection,
      customerInstructions: point.publicServices[0].customerInstructions,
      publicNotice: point.publicServices[0].publicNotice,
    },
  };
}

function pagination(query) {
  return {
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  };
}

function pageResult(points, limit, serializer) {
  const hasMore = points.length > limit;
  const page = hasMore ? points.slice(0, limit) : points;
  return {
    data: page.map(serializer),
    nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
  };
}

export function createHubPointsService({ prismaClient, clock = () => new Date() }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    // Existing operational directory contract. Do not require customer-facing opt-in here.
    async listActive(query) {
      const now = clock();
      const where = {
        status: "ACTIVE",
        serviceZone: {
          isActive: true,
          state: {
            isActive: true,
            country: { isActive: true, code: query.countryCode },
            ...(query.stateCode ? { code: query.stateCode } : {}),
          },
          availability: { some: activeParcelAvailability(now) },
          ...(query.serviceZoneId ? { id: query.serviceZoneId } : {}),
          ...(query.lgaName ? { lga: { is: { name: { equals: query.lgaName, mode: "insensitive" } } } } : {}),
        },
        ...(query.q ? {
          OR: [
            { name: { contains: query.q, mode: "insensitive" } },
            { address: { contains: query.q, mode: "insensitive" } },
          ],
        } : {}),
      };
      const points = await prismaClient.hubPoint.findMany({
        where,
        include: {
          serviceZone: {
            include: {
              lga: { select: { name: true } },
              state: { include: { country: { select: { code: true, name: true } } } },
            },
          },
        },
        ...pagination(query),
      });
      return pageResult(points, query.limit, serializeOperationalHubPoint);
    },

    // Customer-facing directory. Public eligibility is intentionally stricter.
    async listDiscoverable(query) {
      const now = clock();
      const where = {
        status: "ACTIVE",
        publicServices: {
          some: {
            serviceType: "PARCEL_DELIVERY",
            isDiscoverable: true,
            OR: [{ acceptsDropOff: true }, { supportsCollection: true }],
            AND: [{
              OR: [
                { unavailableFrom: null },
                { unavailableFrom: { gt: now } },
                { unavailableUntil: { lte: now } },
              ],
            }],
          },
        },
        serviceZone: {
          isActive: true,
          state: {
            isActive: true,
            country: { isActive: true, code: query.countryCode },
            ...(query.stateCode ? { code: query.stateCode } : {}),
          },
          availability: { some: activeParcelAvailability(now) },
          ...(query.serviceZoneId ? { id: query.serviceZoneId } : {}),
          ...(query.lgaName ? { lga: { is: { name: { equals: query.lgaName, mode: "insensitive" } } } } : {}),
        },
        AND: [
          { OR: [{ partnerId: null }, { partner: { is: { status: "ACTIVE", verificationStatus: "VERIFIED" } } }] },
          ...(query.q ? [{
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { address: { contains: query.q, mode: "insensitive" } },
            ],
          }] : []),
        ],
      };
      const points = await prismaClient.hubPoint.findMany({
        where,
        include: {
          publicServices: { where: { serviceType: "PARCEL_DELIVERY", isDiscoverable: true }, take: 1 },
          serviceZone: {
            include: {
              lga: { select: { name: true } },
              state: { include: { country: { select: { code: true, name: true } } } },
            },
          },
        },
        ...pagination(query),
      });
      return pageResult(points, query.limit, serializeDiscoverableHubPoint);
    },
  };
}
