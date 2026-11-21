import { createCustomerOverviewRepository } from "./customer-overview.repository.js";

export function createCustomerOverviewService({ prismaClient, repository }) {
  const repo = repository ?? createCustomerOverviewRepository({ prismaClient });

  return {
    async getOverview({ userId }) {
      if (!userId) throw new Error("An authenticated customer user ID is required.");

      const [
        openDeliveryCount,
        unreadNotificationCount,
        unresolvedSupportTicketCount,
        recentDeliveries,
      ] = await Promise.all([
        repo.countOpenDeliveries(userId),
        repo.countUnreadNotifications(userId),
        repo.countUnresolvedSupportTickets(userId),
        repo.listRecentDeliveries(userId),
      ]);

      return {
        openDeliveryCount,
        unreadNotificationCount,
        unresolvedSupportTicketCount,
        recentDeliveries: recentDeliveries.map(delivery => ({
          ...delivery,
          customerPayableMinor: delivery.customerPayableMinor == null ? null : delivery.customerPayableMinor.toString(),
        })),
      };
    },
  };
}
