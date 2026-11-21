import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerOverviewRepository } from "./customer-overview.repository.js";

test("customer overview repository scopes aggregates and recent deliveries to the authenticated sender", async () => {
  const captured = {};
  const prismaClient = {
    parcelBooking: {
      count: async input => { captured.open = input; return 4; },
      findMany: async input => { captured.recent = input; return []; },
    },
    notification: {
      count: async input => { captured.notifications = input; return 2; },
    },
    supportTicket: {
      count: async input => { captured.support = input; return 1; },
    },
  };
  const repository = createCustomerOverviewRepository({ prismaClient });

  assert.equal(await repository.countOpenDeliveries("customer-1"), 4);
  assert.equal(await repository.countUnreadNotifications("customer-1"), 2);
  assert.equal(await repository.countUnresolvedSupportTickets("customer-1"), 1);
  assert.deepEqual(await repository.listRecentDeliveries("customer-1"), []);

  assert.deepEqual(captured.open.where, {
    senderId: "customer-1",
    status: { notIn: ["COMPLETED", "CANCELLED", "FAILED"] },
  });
  assert.deepEqual(captured.notifications.where, { userId: "customer-1", readAt: null });
  assert.deepEqual(captured.support.where, {
    customerId: "customer-1",
    status: { in: ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"] },
  });
  assert.deepEqual(captured.recent.where, { senderId: "customer-1" });
  assert.deepEqual(captured.recent.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.equal(captured.recent.take, 5);
  assert.deepEqual(Object.keys(captured.recent.select), [
    "id", "publicReference", "status", "pickupAddress", "destinationAddress", "currency", "customerPayableMinor", "createdAt", "updatedAt",
  ]);
});
