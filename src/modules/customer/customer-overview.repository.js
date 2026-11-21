export function createCustomerOverviewRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    countOpenDeliveries(userId) {
      return prismaClient.parcelBooking.count({
        where: {
          senderId: userId,
          status: { notIn: ["COMPLETED", "CANCELLED", "FAILED"] },
        },
      });
    },

    countUnreadNotifications(userId) {
      return prismaClient.notification.count({
        where: { userId, readAt: null },
      });
    },

    countUnresolvedSupportTickets(userId) {
      return prismaClient.supportTicket.count({
        where: {
          customerId: userId,
          status: { in: ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"] },
        },
      });
    },

    listRecentDeliveries(userId) {
      return prismaClient.parcelBooking.findMany({
        where: { senderId: userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 5,
        select: {
          id: true,
          publicReference: true,
          status: true,
          pickupAddress: true,
          destinationAddress: true,
          currency: true,
          customerPayableMinor: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    },
  };
}
