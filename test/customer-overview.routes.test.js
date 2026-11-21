import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createCustomerOverviewRouter } from "../src/modules/customer/customer-overview.routes.js";
import { requireRole } from "../src/modules/auth/auth.middleware.js";

async function withServer(app, run) {
  const server = app.listen(0);
  try {
    const address = server.address();
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

function createApp(prismaClient) {
  const app = express();
  const authMiddleware = (req, _res, next) => {
    req.user = { id: req.get("x-user-id") ?? "customer-1", role: req.get("x-user-role") ?? "CUSTOMER" };
    next();
  };
  app.use("/api/v1/customer", createCustomerOverviewRouter({ prismaClient, authMiddleware, roleMiddleware: requireRole }));
  return app;
}

test("customer overview is customer-only and returns customer-scoped aggregates", async () => {
  const prismaClient = {
    parcelBooking: {
      count: async ({ where }) => {
        assert.equal(where.senderId, "customer-1");
        return 4;
      },
      findMany: async ({ where, take, select }) => {
        assert.equal(where.senderId, "customer-1");
        assert.equal(take, 5);
        assert.equal(select.recipientPhone, undefined);
        return [{ id: "booking-1", publicReference: "LH-PCL-1", status: "IN_TRANSIT", pickupAddress: "Ikeja", destinationAddress: "Yaba", currency: "NGN", customerPayableMinor: 12500n, createdAt: "2026-11-17T10:00:00.000Z", updatedAt: "2026-11-17T10:05:00.000Z" }];
      },
    },
    notification: { count: async ({ where }) => { assert.equal(where.userId, "customer-1"); return 2; } },
    supportTicket: { count: async ({ where }) => { assert.equal(where.customerId, "customer-1"); return 1; } },
  };
  await withServer(createApp(prismaClient), async base => {
    const denied = await fetch(`${base}/api/v1/customer/overview`, { headers: { "x-user-role": "DRIVER" } });
    assert.equal(denied.status, 403);

    const allowed = await fetch(`${base}/api/v1/customer/overview`);
    assert.equal(allowed.status, 200);
    const body = await allowed.json();
    assert.deepEqual(body.data, {
      openDeliveryCount: 4,
      unreadNotificationCount: 2,
      unresolvedSupportTicketCount: 1,
      recentDeliveries: [{ id: "booking-1", publicReference: "LH-PCL-1", status: "IN_TRANSIT", pickupAddress: "Ikeja", destinationAddress: "Yaba", currency: "NGN", customerPayableMinor: "12500", createdAt: "2026-11-17T10:00:00.000Z", updatedAt: "2026-11-17T10:05:00.000Z" }],
    });
  });
});
