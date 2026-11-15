export function createHubAdditionalOperationsRepository({ prismaClient }) {
  return {
    findByIdempotencyKey(key, tx = prismaClient) {
      return tx.hubAdditionalOperation.findUnique({
        where: { idempotencyKey: key },
        include: { packages: true },
      });
    },
    findHub(hubPointId, tx = prismaClient) {
      return tx.hubPoint.findUnique({
        where: { id: hubPointId },
        select: { id: true, name: true, status: true },
      });
    },
    findMembership(hubPointId, userId, tx = prismaClient) {
      return tx.hubPointOperator.findUnique({
        where: { hubPointId_userId: { hubPointId, userId } },
        select: { id: true, role: true, isActive: true, user: { select: { status: true, emailVerifiedAt: true } } },
      });
    },
    findBookingLeg(deliveryLegId, tx = prismaClient) {
      return tx.deliveryLeg.findUnique({
        where: { id: deliveryLegId },
        include: {
          parcelBooking: {
            select: { id: true, publicReference: true, senderId: true, integrationClientId: true, status: true },
          },
        },
      });
    },
    findHubIntake({ parcelBookingId, deliveryLegId, hubPointId }, tx = prismaClient) {
      return tx.hubIntakeRecord.findFirst({
        where: { parcelBookingId, deliveryLegId, hubPointId, status: "RECEIVED" },
        select: { id: true, receivedAt: true },
      });
    },
    findPackages(parcelBookingId, packageIds, tx = prismaClient) {
      return tx.parcelBookingPackage.findMany({
        where: { parcelBookingId, id: { in: packageIds } },
        select: {
          id: true, parcelBookingId: true, packageCategory: true, weightGrams: true,
          lengthMm: true, widthMm: true, heightMm: true, assessmentStatus: true,
        },
        orderBy: { id: "asc" },
      });
    },
    findConflictingOperations({ operationType, packageIds }, tx = prismaClient) {
      return tx.hubAdditionalOperation.findMany({
        where: {
          operationType,
          status: { in: ["REQUESTED", "AUTHORIZED"] },
          packages: { some: { packageId: { in: packageIds } } },
        },
        select: { id: true, status: true, operationType: true },
      });
    },
    createOperation(data, tx = prismaClient) {
      const { packageSnapshots, ...operationData } = data;
      return tx.hubAdditionalOperation.create({
        data: {
          ...operationData,
          packages: {
            create: packageSnapshots.map(({ packageId, parcelBookingId, ...snapshot }) => ({
              ...snapshot,
              package: {
                connect: { id_parcelBookingId: { id: packageId, parcelBookingId } },
              },
            })),
          },
        },
        include: { packages: true },
      });
    },
    findOperation(operationId, tx = prismaClient) {
      return tx.hubAdditionalOperation.findUnique({
        where: { id: operationId },
        include: {
          packages: true,
          parcelBooking: { select: { id: true, publicReference: true, senderId: true, integrationClientId: true } },
          deliveryLeg: { select: { id: true, status: true, sequence: true } },
          hubPoint: { select: { id: true, name: true, status: true } },
        },
      });
    },
    updateOperation(operationId, data, tx = prismaClient) {
      return tx.hubAdditionalOperation.update({
        where: { id: operationId },
        data,
        include: { packages: true },
      });
    },
    listOperations({ hubPointId, status, cursor, limit }, tx = prismaClient) {
      return tx.hubAdditionalOperation.findMany({
        where: { hubPointId, ...(status ? { status } : {}) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        include: {
          packages: true,
          parcelBooking: { select: { id: true, publicReference: true } },
          deliveryLeg: { select: { id: true, sequence: true, status: true } },
        },
      });
    },
    createAudit(data, tx = prismaClient) {
      return tx.operationalAuditEvent.create({ data });
    },
  };
}
