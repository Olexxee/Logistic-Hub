export function createRecipientAuthorizationRepository({ prismaClient }) {
  return Object.freeze({
    transaction(work) {
      return prismaClient.$transaction(work, { isolationLevel: "Serializable" });
    },
    lockBooking(id, tx) {
      return tx.$queryRaw`SELECT "id" FROM "parcel_bookings" WHERE "id" = ${id} FOR UPDATE`;
    },
    lockDeliveryLeg(id, tx) {
      return tx.$queryRaw`SELECT "id" FROM "delivery_legs" WHERE "id" = ${id} FOR UPDATE`;
    },
    lockIntake(id, tx) {
      return tx.$queryRaw`SELECT "id" FROM "hub_intake_records" WHERE "id" = ${id} FOR UPDATE`;
    },
    lockHub(id, tx) {
      return tx.$queryRaw`SELECT "id" FROM "hub_points" WHERE "id" = ${id} FOR UPDATE`;
    },
    async lockRateLimitScopes(scopes, tx) {
      for (const scope of [...new Set(scopes.filter(Boolean))].sort()) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
      }
    },
    lockChallenge(id, hubPointId, tx) {
      return tx.$queryRaw`SELECT "id" FROM "recipient_authorization_challenges" WHERE "id" = ${id} AND "hubPointId" = ${hubPointId} FOR UPDATE`;
    },
    findIntakeContext(id, tx) {
      return tx.hubIntakeRecord.findUnique({
        where: { id },
        include: {
          parcelBooking: {
            select: {
              id: true, publicReference: true, senderId: true, integrationClientId: true,
              status: true, paymentStatus: true,
              recipientHandoffMode: true, recipientHubPointId: true,
              recipientIsSender: true, recipientEmail: true,
            },
          },
          deliveryLeg: {
            select: {
              id: true, parcelBookingId: true, sequence: true, status: true,
              destinationHubPointId: true, originHubPointId: true, type: true,
            },
          },
          hubPoint: { select: { id: true, name: true, status: true, supportsCollection: true } },
          packageAttributions: {
            select: { id: true, packageId: true, decision: true, partnerId: true },
          },
          disposition: { select: { id: true, status: true, nextDeliveryLegId: true } },
          driverAssignmentHubRecovery: { select: { id: true, status: true } },
        },
      });
    },
    findUser(id, tx) {
      return tx.user.findUnique({
        where: { id },
        select: { id: true, status: true, emailVerifiedAt: true },
      });
    },
    findHubOperator(hubPointId, userId, tx) {
      return tx.hubPointOperator.findUnique({
        where: { hubPointId_userId: { hubPointId, userId } },
        select: { id: true, isActive: true, role: true },
      });
    },
    findLatestDeliveryLeg(parcelBookingId, tx) {
      return tx.deliveryLeg.findFirst({
        where: { parcelBookingId },
        orderBy: [{ sequence: "desc" }, { id: "desc" }],
        select: { id: true, sequence: true },
      });
    },
    countBookingPackages(parcelBookingId, tx) {
      return tx.parcelBookingPackage.count({ where: { parcelBookingId } });
    },
    findOpenPackageEvents(attributionIds, tx) {
      if (!attributionIds.length) return Promise.resolve([]);
      return tx.hubCustodyPackageEvent.findMany({
        where: {
          eventType: "OPENED",
          intakeAttributionId: { in: attributionIds },
          closingEvents: { none: {} },
        },
        select: { id: true, intakeAttributionId: true, packageId: true },
      });
    },
    findBlockingOperationalCase(deliveryLegId, tx) {
      return tx.operationalCase.findFirst({
        where: {
          deliveryLegId,
          status: { in: ["OPEN", "TRIAGED", "IN_PROGRESS"] },
          type: { in: ["FAILED_HANDOVER", "DAMAGED_PARCEL", "MISSING_PARCEL", "FAILED_DELIVERY", "ROUTE_DISRUPTION"] },
        },
        select: { id: true, type: true, status: true },
      });
    },
    findLatestChallenge(parcelBookingId, deliveryLegId, tx) {
      return tx.recipientAuthorizationChallenge.findFirst({
        where: { parcelBookingId, deliveryLegId, action: "RECIPIENT_HUB_COLLECTION" },
        orderBy: [{ sequence: "desc" }, { createdAt: "desc" }],
      });
    },
    findActiveChallenge(parcelBookingId, deliveryLegId, tx) {
      return tx.recipientAuthorizationChallenge.findFirst({
        where: {
          parcelBookingId, deliveryLegId, action: "RECIPIENT_HUB_COLLECTION",
          intakeRecordId: { not: null },
          status: { in: ["PENDING_DELIVERY", "ACTIVE", "VERIFIED"] },
        },
        orderBy: [{ sequence: "desc" }, { createdAt: "desc" }],
      });
    },
    countRecentDeliveryAttempts(recipientContactHash, since, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.count({
        where: { recipientContactHash, requestedAt: { gte: since } },
      });
    },
    countRecentBookingAttempts(parcelBookingId, since, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.count({
        where: { requestedAt: { gte: since }, challenge: { is: { parcelBookingId } } },
      });
    },
    countRecentHubAttempts(hubPointId, since, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.count({
        where: { requestedAt: { gte: since }, challenge: { is: { hubPointId } } },
      });
    },
    countRecentIpAttempts(requestIpHash, since, tx) {
      if (!requestIpHash) return Promise.resolve(0);
      return tx.recipientAuthorizationDeliveryAttempt.count({
        where: { requestIpHash, requestedAt: { gte: since } },
      });
    },
    findLatestDeliveryAttempt(recipientContactHash, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.findFirst({
        where: { recipientContactHash },
        orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
        select: { id: true, requestedAt: true },
      });
    },
    findLatestChallengeForIntake({ hubPointId, intakeRecordId, parcelBookingId, deliveryLegId }, tx) {
      return tx.recipientAuthorizationChallenge.findFirst({
        where: {
          hubPointId,
          intakeRecordId,
          parcelBookingId,
          deliveryLegId,
          action: "RECIPIENT_HUB_COLLECTION",
        },
        orderBy: [{ sequence: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          status: true,
          emailDeliveryStatus: true,
          expiresAt: true,
          failedAttempts: true,
          maxAttempts: true,
          verifiedAt: true,
          consumedAt: true,
          deliveryVersion: true,
        },
      });
    },
    findLatestChallengeDeliveryAttempt(challengeId, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.findFirst({
        where: { challengeId },
        orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
        select: { requestedAt: true },
      });
    },
    findLatestChallengeForIntake({ hubPointId, intakeRecordId, parcelBookingId, deliveryLegId }, tx) {
      return tx.recipientAuthorizationChallenge.findFirst({
        where: { hubPointId, intakeRecordId, parcelBookingId, deliveryLegId, action: "RECIPIENT_HUB_COLLECTION" },
        orderBy: [{ sequence: "desc" }, { createdAt: "desc" }],
        select: {
          id: true, status: true, emailDeliveryStatus: true, expiresAt: true,
          failedAttempts: true, maxAttempts: true, verifiedAt: true, consumedAt: true, deliveryVersion: true,
        },
      });
    },
    findLatestChallengeDeliveryAttempt(challengeId, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.findFirst({
        where: { challengeId },
        orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
        select: { requestedAt: true },
      });
    },
    createChallenge(data, tx) {
      return tx.recipientAuthorizationChallenge.create({ data });
    },
    updateChallenge(id, data, tx) {
      return tx.recipientAuthorizationChallenge.update({ where: { id }, data });
    },
    supersedeOlderAttempts(challengeId, deliveryVersion, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.updateMany({
        where: {
          challengeId,
          deliveryVersion: { lt: deliveryVersion },
          deliveryStatus: { in: ["PENDING", "ACCEPTED"] },
        },
        data: { deliveryStatus: "SUPERSEDED" },
      });
    },
    createDeliveryAttempt(data, tx) {
      return tx.recipientAuthorizationDeliveryAttempt.create({ data });
    },
    createAudit(data, tx) {
      return tx.operationalAuditEvent.create({ data });
    },
  });
}
