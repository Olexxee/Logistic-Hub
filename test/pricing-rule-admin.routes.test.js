import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createPricingRuleAdminRouter } from "../src/modules/partner-pricing/pricing-rule-admin.routes.js";

async function runRequest({ role = "ADMIN", method = "GET", path = "/", body, prismaClient }) {
  const app = express();
  app.use(express.json());
  app.use("/", createPricingRuleAdminRouter({
    prismaClient,
    authMiddleware: (req, res, next) => {
      if (role === "ANONYMOUS") return res.status(401).json({ success: false, error: { code: "UNAUTHORIZED" } });
      req.user = { id: "admin-1", role };
      next();
    },
    adminMiddleware: (req, res, next) => req.user.role === "ADMIN"
      ? next() : res.status(403).json({ success: false, error: { code: "FORBIDDEN" } }),
  }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("connection-fee administration requires an authenticated platform administrator", async () => {
  const prismaClient = { pricingRule: { findMany: async () => [] } };
  const anonymous = await runRequest({ role: "ANONYMOUS", prismaClient });
  assert.equal(anonymous.status, 401);
  const customer = await runRequest({ role: "CUSTOMER", prismaClient });
  assert.equal(customer.status, 403);
  const admin = await runRequest({ role: "ADMIN", prismaClient });
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.body.data.items, []);
});

test("connection-fee administration creates only an inactive audited draft", async () => {
  const rows = [];
  const events = [];
  const tx = {
    serviceZone: { findUnique: async () => ({ id: "zone-1" }) },
    pricingRule: {
      findFirst: async () => null,
      create: async ({ data }) => { const row = { id: "rule-1", ...data }; rows.push(row); return row; },
    },
    operationalAuditEvent: { create: async ({ data }) => { events.push(data); } },
  };
  const prismaClient = { ...tx, $transaction: async callback => callback(tx) };
  const result = await runRequest({ method: "POST", path: "/", prismaClient, body: {
    serviceZoneId: "zone-1", currency: "NGN", fixedConnectionFeeMinor: "0",
    effectiveFrom: "2026-12-29T00:00:00.000Z", reason: "Explicitly waived fee",
  } });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.rule.isActive, false);
  assert.equal(result.body.data.rule.fixedConnectionFeeMinor, "0");
  assert.equal(events[0].action, "PARCEL_CONNECTION_FEE_DRAFT_CREATED");
});
