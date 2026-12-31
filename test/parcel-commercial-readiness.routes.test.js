import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createParcelCommercialReadinessRouter } from "../src/modules/partner-pricing/parcel-commercial-readiness.routes.js";

async function request({ role = "ADMIN", prismaClient, path = "/parcel-bookings/booking-1" }) {
  const app = express();
  app.use("/", createParcelCommercialReadinessRouter({
    prismaClient,
    authMiddleware: (req, res, next) => {
      if (role === "ANONYMOUS") return res.status(401).json({ success: false, error: { code: "UNAUTHORIZED" } });
      req.user = { id: "admin-1", role }; next();
    },
    adminMiddleware: (req, res, next) => req.user.role === "ADMIN"
      ? next() : res.status(403).json({ success: false, error: { code: "FORBIDDEN" } }),
  }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("commercial readiness diagnostics are restricted to platform administrators", async () => {
  const prismaClient = {};
  assert.equal((await request({ role: "ANONYMOUS", prismaClient })).status, 401);
  assert.equal((await request({ role: "CUSTOMER", prismaClient })).status, 403);
});

test("commercial readiness endpoint returns independent blockers for an existing booking", async () => {
  const booking = {
    id: "booking-1", publicReference: "LH-TEST", status: "DRAFT", currency: "NGN",
    pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    pickupStateId: null, pickupLgaId: null, destinationStateId: null, destinationLgaId: null,
    parcelPackages: [{ id: "pkg-1", packageSequence: 1, packageCategory: "clothing", weightGrams: 1000 }],
  };
  const tx = {
    parcelBooking: { findUnique: async () => booking },
    pricingRule: { findMany: async () => [] },
    transportPartner: { count: async () => 0 },
    partnerAgreement: { count: async () => 0 },
    partnerRateCard: { count: async () => 0 },
    partnerRate: { findMany: async () => [] },
  };
  const result = await request({ prismaClient: { $transaction: callback => callback(tx) } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.platformConnectionFee.blocker, "REQUIRES_OPERATIONAL_PRICING");
  assert.equal(result.body.data.partnerPrerequisites.activeAgreement.status, "NO_ACTIVE_AGREEMENT");
  assert.equal(result.body.data.partnerPrerequisites.routeRateCoverage.status, "NO_COVERAGE");
});
