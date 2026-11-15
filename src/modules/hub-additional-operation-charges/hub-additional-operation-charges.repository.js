export function createHubAdditionalOperationChargesRepository({ prismaClient }) {
  return {
    findOperation(operationId, tx = prismaClient) {
      return tx.hubAdditionalOperation.findUnique({
        where: { id: operationId },
        include: {
          packages: true,
          parcelBooking: { select: { id: true, currency: true } },
          deliveryLeg: { select: { id: true, status: true } },
          hubPoint: { select: { id: true, status: true } },
          chargeAssessment: { include: { items: true } },
        },
      });
    },
    findAvailability({ hubPointId, operationType }, at, tx = prismaClient) {
      return tx.platformOperationalTariffAvailability.findMany({
        where: {
          scope: "HUB_HANDLING",
          serviceType: "PARCEL_DELIVERY",
          operationType,
          hubPointId,
          legType: null,
          serviceZoneId: null,
          originHubPointId: null,
          destinationHubPointId: null,
          isEnabled: true,
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: at } }] },
            { OR: [{ endsAt: null }, { endsAt: { gt: at } }] },
          ],
        },
      });
    },
    findTariffs({ hubPointId, operationType, parcelCategories, currency }, at, tx = prismaClient) {
      return tx.platformOperationalTariff.findMany({
        where: {
          scope: "HUB_HANDLING",
          serviceType: "PARCEL_DELIVERY",
          operationType,
          hubPointId,
          legType: null,
          serviceZoneId: null,
          originHubPointId: null,
          destinationHubPointId: null,
          parcelCategory: { in: parcelCategories },
          currency,
          status: "ACTIVE",
          effectiveFrom: { lte: at },
          AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: at } }] }],
        },
        orderBy: [{ parcelCategory: "asc" }, { version: "desc" }, { id: "asc" }],
      });
    },
    createAssessment({ operationId, parcelBookingId, hubPointId, operationType, serviceCompletedAt, currency, customerChargeMinor, platformChargeMinor, totalCustomerChargeMinor, assessedAt, items }, tx = prismaClient) {
      return tx.hubAdditionalOperationChargeAssessment.create({
        data: {
          operation: { connect: { id: operationId } },
          parcelBooking: { connect: { id: parcelBookingId } },
          hubPointId,
          operationType,
          serviceCompletedAt,
          currency,
          customerChargeMinor,
          platformChargeMinor,
          totalCustomerChargeMinor,
          assessedAt,
          items: {
            create: items.map(item => ({
              currency,
              customerChargeMinor: item.customerChargeMinor,
              platformChargeMinor: item.platformChargeMinor,
              totalCustomerChargeMinor: item.totalCustomerChargeMinor,
              packageCategorySnapshot: item.packageCategorySnapshot,
              weightGramsSnapshot: item.weightGramsSnapshot,
              lengthMmSnapshot: item.lengthMmSnapshot,
              widthMmSnapshot: item.widthMmSnapshot,
              heightMmSnapshot: item.heightMmSnapshot,
              tariffSnapshot: item.tariffSnapshot,
              operationPackage: {
                connect: {
                  hubAdditionalOperationId_packageId: {
                    hubAdditionalOperationId: operationId,
                    packageId: item.packageId,
                  },
                },
              },
              tariff: { connect: { id: item.tariffId } },
            })),
          },
        },
        include: { items: true },
      });
    },
    createAudit(data, tx = prismaClient) {
      return tx.operationalAuditEvent.create({ data });
    },
  };
}
