import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import { createParcelBookingsRouter } from "../src/modules/parcels/parcel-bookings.routes.js";
import { createPartnerPricingRouter } from "../src/modules/partner-pricing/partner-pricing.routes.js";
import { errorHandler } from "../src/shared/http/error-handler.js";

const bookingRecord = {
  id: "booking-1",
  senderId: "sender-1",
  status: "DRAFT",
  currency: "NGN",
  pricingSnapshot: null,
};
const quoteRecord = {
  id: "quote-1",
  parcelBookingId: "booking-1",
  version: 1,
  assessmentGroupId: "group-1",
  status: "OFFERED",
  currency: "NGN",
  transportChargeMinor: 1000n,
  collectionChargeMinor: 0n,
  hubHandlingChargeMinor: 0n,
  destinationDeliveryChargeMinor: 0n,
  platformChargeMinor: 200n,
  otherChargesMinor: 0n,
  totalCustomerChargeMinor: 1200n,
  chargeBreakdown: {},
  expiresAt: new Date("2026-12-01T12:00:00.000Z"),
  offeredAt: new Date("2026-11-27T12:00:00.000Z"),
  acceptedAt: null,
  inputSnapshot: { source: "ADMIN_OPERATIONAL_TRIP", routeSnapshot: { routeMode: "LOCAL_DIRECT" } },
};

function createApp() {
  const tx = {
    shipmentQuote: {
      findFirst: async () => ({ ...quoteRecord, parcelBooking: bookingRecord }),
    },
  };
  const prismaClient = {
    parcelBooking: { findUnique: async () => bookingRecord },
    shipmentQuote: { findMany: async () => [quoteRecord] },
    $transaction: async work => work(tx),
  };
  const authMiddleware = (req, _res, next) => {
    req.user = {
      id: req.get("x-user-id") ?? "sender-1",
      role: req.get("x-user-role") ?? "CUSTOMER",
    };
    next();
  };
  const adminMiddleware = (req, res, next) => req.user?.role === "ADMIN"
    ? next()
    : res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "Admin access required." } });
  const app = express();
  app.use(express.json());
  // Match src/app.js mount order: the parcel router is mounted before partner pricing.
  app.use("/api/v1/parcel-bookings", createParcelBookingsRouter({ prismaClient, authMiddleware }));
  app.use("/api/v1", createPartnerPricingRouter({ prismaClient, authMiddleware, adminMiddleware }));
  app.use(errorHandler);
  return app;
}

async function withServer(app, work) {
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  try {
    await work(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("production mount order exposes quote reads to ADMIN and SUPPORT without leaking execution snapshots", async () => {
  await withServer(createApp(), async base => {
    for (const role of ["ADMIN", "SUPPORT", "CUSTOMER"]) {
      const userId = role === "CUSTOMER" ? "sender-1" : `${role.toLowerCase()}-1`;
      const response = await fetch(`${base}/api/v1/parcel-bookings/booking-1/quotes`, {
        headers: { "x-user-id": userId, "x-user-role": role },
      });
      assert.equal(response.status, 200, role);
      const body = await response.json();
      assert.equal(body.data.items.length, 1);
      assert.equal(body.data.items[0].totalCustomerChargeMinor, "1200");
      assert.equal("inputSnapshot" in body.data.items[0], false);
      assert.equal("driverPayoutMinor" in body.data.items[0], false);
    }
  });
});

test("quote list remains booking-scoped and does not grant staff acceptance authority", async () => {
  await withServer(createApp(), async base => {
    const stranger = await fetch(`${base}/api/v1/parcel-bookings/booking-1/quotes`, {
      headers: { "x-user-id": "stranger-1", "x-user-role": "CUSTOMER" },
    });
    assert.equal(stranger.status, 404);

    const staffAcceptance = await fetch(`${base}/api/v1/parcel-bookings/booking-1/quotes/quote-1/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-id": "support-1", "x-user-role": "SUPPORT" },
      body: "{}",
    });
    assert.equal(staffAcceptance.status, 404);
  });
});
