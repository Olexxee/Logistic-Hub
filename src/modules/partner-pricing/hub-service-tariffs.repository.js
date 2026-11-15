export function createHubServiceTariffsRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    findAgreement: (id, tx = prismaClient) => tx.partnerAgreement.findUnique({
      where: { id }, include: { partner: true },
    }),
    latestCard: (agreementId, tx = prismaClient) => tx.partnerHubServiceRateCard.findFirst({
      where: { agreementId }, orderBy: { version: "desc" }, select: { version: true },
    }),
    listCards: ({ agreementId, where, skip, take }) => prismaClient.partnerHubServiceRateCard.findMany({
      where: { agreementId, ...where }, skip, take,
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      include: { _count: { select: { rates: true } } },
    }),
    countCards: ({ agreementId, where }) => prismaClient.partnerHubServiceRateCard.count({ where: { agreementId, ...where } }),
    getCard: (id, tx = prismaClient) => tx.partnerHubServiceRateCard.findUnique({
      where: { id },
      include: {
        agreement: { include: { partner: { select: { id: true, displayName: true, legalName: true, status: true, verificationStatus: true } } } },
        rates: { orderBy: [{ serviceCategory: "asc" }, { hubPointId: "asc" }, { packageCategory: "asc" }, { minWeightGrams: "asc" }, { id: "asc" }] },
      },
    }),
    createCard: (data, tx) => tx.partnerHubServiceRateCard.create({ data }),
    createRate: (data, tx) => tx.partnerHubServiceRate.create({ data }),
    audit: (data, tx) => tx.operationalAuditEvent.create({ data }),
  };
}
