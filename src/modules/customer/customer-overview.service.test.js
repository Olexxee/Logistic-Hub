import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerOverviewService } from "./customer-overview.service.js";

test("customer overview returns full aggregate counts and the latest five deliveries", async () => {
  const calls = [];
  const repository = {
    countOpenDeliveries: async userId => { calls.push(["open", userId]); return 7; },
    countUnreadNotifications: async userId => { calls.push(["unread", userId]); return 3; },
    countUnresolvedSupportTickets: async userId => { calls.push(["support", userId]); return 2; },
    listRecentDeliveries: async userId => { calls.push(["recent", userId]); return [{ id: "booking-1" }]; },
  };
  const service = createCustomerOverviewService({ prismaClient: {}, repository });
  const result = await service.getOverview({ userId: "customer-1" });

  assert.deepEqual(result, {
    openDeliveryCount: 7,
    unreadNotificationCount: 3,
    unresolvedSupportTicketCount: 2,
    recentDeliveries: [{ id: "booking-1", customerPayableMinor: null }],
  });
  assert.deepEqual(calls.map(([name]) => name).sort(), ["open", "recent", "support", "unread"]);
  assert.ok(calls.every(([, userId]) => userId === "customer-1"));
});

test("customer overview rejects missing customer identity", async () => {
  const service = createCustomerOverviewService({
    prismaClient: {},
    repository: {
      countOpenDeliveries: async () => 0,
      countUnreadNotifications: async () => 0,
      countUnresolvedSupportTickets: async () => 0,
      listRecentDeliveries: async () => [],
    },
  });
  await assert.rejects(service.getOverview({}), /authenticated customer user ID/);
});
