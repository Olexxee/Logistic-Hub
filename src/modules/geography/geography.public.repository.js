export function createPublicGeographyRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    listStates: ({ countryCode }) => prismaClient.state.findMany({
      where: {
        isActive: true,
        country: { code: countryCode, isActive: true },
      },
      select: { id: true, code: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    listLgas: ({ countryCode, stateId }) => prismaClient.lGA.findMany({
      where: {
        stateId,
        state: {
          isActive: true,
          country: { code: countryCode, isActive: true },
        },
      },
      select: { id: true, stateId: true, code: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  };
}
