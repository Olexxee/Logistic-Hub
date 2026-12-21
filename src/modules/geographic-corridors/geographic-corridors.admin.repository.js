const endpointInclude = {
  state: { select: { id: true, code: true, name: true } },
  lga: { select: { id: true, code: true, name: true } },
};

const corridorInclude = {
  originEndpoint: { include: endpointInclude },
  destinationEndpoint: { include: endpointInclude },
};

export function createGeographicCorridorsAdminRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    findState: stateId => prismaClient.state.findUnique({ where: { id: stateId }, select: { id: true } }),
    findLga: (lgaId, stateId) => prismaClient.lGA.findFirst({ where: { id: lgaId, stateId }, select: { id: true, stateId: true } }),
    upsertEndpoint: data => prismaClient.geographicEndpoint.upsert({
      where: { canonicalKey: data.canonicalKey },
      create: data,
      update: {},
    }),
    findCorridorByIdentity: (originEndpointId, destinationEndpointId, serviceType) =>
      prismaClient.geographicCorridor.findUnique({
        where: { originEndpointId_destinationEndpointId_serviceType: { originEndpointId, destinationEndpointId, serviceType } },
      }),
    createCorridor: data => prismaClient.geographicCorridor.create({ data, include: corridorInclude }),
    listCorridors: where => prismaClient.geographicCorridor.findMany({
      where,
      include: corridorInclude,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 200,
    }),
    findCorridor: id => prismaClient.geographicCorridor.findUnique({ where: { id }, include: corridorInclude }),
    updateCorridor: (id, data) => prismaClient.geographicCorridor.update({ where: { id }, data, include: corridorInclude }),
  };
}
