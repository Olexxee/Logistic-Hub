import test from "node:test";
import assert from "node:assert/strict";
import { createPlatformRoutePricingService } from "../src/modules/platform-route-pricing/platform-route-pricing.service.js";

const boundaryGeoJson = {
  type: "Polygon",
  coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
};
const draft = () => ({
  id: "rate-1",
  originServiceZoneId: "zone-a",
  destinationServiceZoneId: "zone-b",
  serviceType: "PARCEL_DELIVERY",
  parcelCategory: "documents",
  minWeightGrams: 1,
  maxWeightGrams: 1000,
  maxLengthMm: 300,
  maxWidthMm: 200,
  maxHeightMm: 100,
  currency: "NGN",
  customerTransportChargeMinor: 150000n,
  platformChargeMinor: 10000n,
  driverPayoutMinor: 90000n,
  estimatedTransitMinutes: 60,
  effectiveFrom: new Date("2026-11-20T00:00:00.000Z"),
  effectiveUntil: new Date("2026-12-20T00:00:00.000Z"),
  version: 1,
  status: "DRAFT",
});

function createHarness(rate) {
  const auditEvents = [];
  let updateArgs;
  const tx = {
    platformRouteRate: {
      findUnique: async () => rate,
      findFirst: async () => null,
      update: async args => { updateArgs = args; return { ...rate, ...args.data }; },
    },
    serviceZone: {
      findMany: async () => [
        { id: "zone-a", boundaryGeoJson },
        { id: "zone-b", boundaryGeoJson },
      ],
    },
    operationalAuditEvent: {
      create: async args => { auditEvents.push(args.data); return args.data; },
    },
  };
  const prismaClient = {
    $transaction: async (callback, options) => {
      assert.equal(options.isolationLevel, "Serializable");
      assert.equal(options.timeout, 15000);
      return callback(tx);
    },
  };
  return { service: createPlatformRoutePricingService({ prismaClient }), auditEvents, getUpdateArgs: () => updateArgs };
}

test("draft tariff update persists exact minor units, clears optional fields and writes audit event", async () => {
  const harness = createHarness(draft());
  const result = await harness.service.updateDraft("rate-1", {
    originServiceZoneId: "zone-a",
    destinationServiceZoneId: "zone-b",
    serviceType: "PARCEL_DELIVERY",
    parcelCategory: "documents",
    minWeightGrams: 1,
    maxWeightGrams: 1000,
    maxLengthMm: null,
    maxWidthMm: null,
    maxHeightMm: null,
    currency: "NGN",
    customerTransportChargeMinor: "175025",
    platformChargeMinor: "2500",
    driverPayoutMinor: "100000",
    estimatedTransitMinutes: null,
    effectiveFrom: new Date("2026-11-21T00:00:00.000Z"),
    effectiveUntil: null,
    reason: "Updated commercial assumptions",
  }, "admin-1");

  assert.equal(result.customerTransportChargeMinor, "175025");
  assert.equal(result.platformChargeMinor, "2500");
  assert.equal(result.driverPayoutMinor, "100000");
  assert.equal(result.maxLengthMm, null);
  assert.equal(result.estimatedTransitMinutes, null);
  assert.equal(result.effectiveUntil, null);
  assert.equal(result.version, 1);
  assert.equal(harness.getUpdateArgs().data.customerTransportChargeMinor, 175025n);
  assert.equal(harness.auditEvents.length, 1);
  assert.equal(harness.auditEvents[0].action, "PLATFORM_ROUTE_RATE_DRAFT_UPDATED");
  assert.equal(harness.auditEvents[0].reason, "Updated commercial assumptions");
});

test("draft tariff update rejects an active tariff without attempting zone or rate writes", async () => {
  const active = { ...draft(), status: "ACTIVE" };
  const harness = createHarness(active);
  await assert.rejects(
    harness.service.updateDraft("rate-1", {}, "admin-1"),
    error => error.code === "PLATFORM_ROUTE_RATE_NOT_DRAFT" && error.statusCode === 409,
  );
  assert.equal(harness.getUpdateArgs(), undefined);
  assert.equal(harness.auditEvents.length, 0);
});
