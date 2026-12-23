import test from "node:test";
import assert from "node:assert/strict";
import { assessPlatformDriverPayout } from "./platform-driver-payout-assessment.service.js";

test("driver payout assessment rejects unsupported categories before querying payout rules", async () => {
  let lookups = 0;
  await assert.rejects(
    assessPlatformDriverPayout({
      tx: { platformDriverPayoutRule: { findMany: async () => { lookups += 1; return []; } } },
      leg: { id: "leg-1", type: "LOCAL_PICKUP", originServiceZoneId: "zone-a" },
      packages: [{ id: "pkg-1", packageCategory: "fragile", weightGrams: 500 }],
      currency: "NGN",
      now: new Date("2026-11-20T12:00:00.000Z"),
    }),
    error => error.code === "INVALID_DRIVER_PAYOUT_ASSESSMENT",
  );
  assert.equal(lookups, 0);
});

test("driver payout assessment still distinguishes missing weight from invalid category", async () => {
  const result = await assessPlatformDriverPayout({
    tx: { platformDriverPayoutRule: { findMany: async () => [] } },
    leg: { id: "leg-1", type: "LOCAL_PICKUP", originServiceZoneId: "zone-a" },
    packages: [{ id: "pkg-1", packageCategory: "other", weightGrams: null }],
    currency: "NGN",
    now: new Date("2026-11-20T12:00:00.000Z"),
  });
  assert.equal(result.status, "REQUIRES_MEASUREMENT");
});


const payoutNow = new Date("2026-11-20T12:00:00.000Z");
const canonicalBooking = {
  pickupStateId: "state-a", pickupLgaId: "lga-a",
  destinationStateId: "state-b", destinationLgaId: "lga-b",
};

function canonicalPayoutTx({ rules = [], memberships = [{ serviceZoneId: "zone-a" }] } = {}) {
  let ruleWhere = null;
  const tx = {
    lGA: { findFirst: async ({ where }) => ({ id: where.id, stateId: where.stateId }) },
    geographicEndpoint: { findUnique: async ({ where }) => ({
      id: where.canonicalKey === "LGA:lga-a" ? "endpoint-lga-a" : "endpoint-lga-b",
      scope: "LGA",
      stateId: where.canonicalKey === "LGA:lga-a" ? "state-a" : "state-b",
      lgaId: where.canonicalKey === "LGA:lga-a" ? "lga-a" : "lga-b",
    }) },
    serviceZoneLga: { findMany: async () => memberships },
    platformDriverPayoutRule: {
      findMany: async ({ where }) => { ruleWhere = where; return rules; },
    },
  };
  return { tx, getRuleWhere: () => ruleWhere };
}

test("canonical local pickup payout resolves only the booking pickup LGA rule", async () => {
  const rule = {
    id: "payout-lga-a", serviceZoneId: null, geographicEndpointId: "endpoint-lga-a",
    legType: "LOCAL_PICKUP", parcelCategory: "other", minWeightGrams: 0, maxWeightGrams: 1000,
    currency: "NGN", driverPayoutMinor: 25000n, version: 3, status: "ACTIVE",
    effectiveFrom: new Date("2026-11-01T00:00:00.000Z"), effectiveUntil: null,
  };
  const { tx, getRuleWhere } = canonicalPayoutTx({ rules: [rule] });
  const result = await assessPlatformDriverPayout({
    tx,
    leg: { id: "leg-pickup", type: "LOCAL_PICKUP", originServiceZoneId: "zone-a" },
    booking: canonicalBooking,
    packages: [{ id: "pkg-a", packageCategory: "other", weightGrams: 500 }],
    currency: "NGN", now: payoutNow,
  });
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.geographicEndpointId, "endpoint-lga-a");
  assert.equal(result.stateId, "state-a");
  assert.equal(result.lgaId, "lga-a");
  assert.equal(result.totalDriverPayoutMinor, "25000");
  assert.equal(getRuleWhere().geographicEndpointId, "endpoint-lga-a");
  assert.equal(getRuleWhere().serviceZoneId, null);
});

test("canonical final-mile payout resolves only the booking destination LGA rule", async () => {
  const rule = {
    id: "payout-lga-b", serviceZoneId: null, geographicEndpointId: "endpoint-lga-b",
    legType: "FINAL_MILE", parcelCategory: "other", minWeightGrams: 0, maxWeightGrams: 1000,
    currency: "NGN", driverPayoutMinor: 30000n, version: 1, status: "ACTIVE",
    effectiveFrom: new Date("2026-11-01T00:00:00.000Z"), effectiveUntil: null,
  };
  const { tx, getRuleWhere } = canonicalPayoutTx({ rules: [rule] });
  const result = await assessPlatformDriverPayout({
    tx,
    leg: { id: "leg-final", type: "FINAL_MILE", destinationServiceZoneId: "zone-b" },
    booking: canonicalBooking,
    packages: [{ id: "pkg-a", packageCategory: "other", weightGrams: 500 }],
    currency: "NGN", now: payoutNow,
  });
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.geographicEndpointId, "endpoint-lga-b");
  assert.equal(getRuleWhere().geographicEndpointId, "endpoint-lga-b");
  assert.equal(getRuleWhere().serviceZoneId, null);
});

test("missing canonical LGA payout rule does not fall back to the legacy ServiceZone rule", async () => {
  const { tx, getRuleWhere } = canonicalPayoutTx({ rules: [] });
  const result = await assessPlatformDriverPayout({
    tx,
    leg: { id: "leg-pickup", type: "LOCAL_PICKUP", originServiceZoneId: "zone-a" },
    booking: canonicalBooking,
    packages: [{ id: "pkg-a", packageCategory: "other", weightGrams: 500 }],
    currency: "NGN", now: payoutNow,
  });
  assert.equal(result.status, "NO_PAYOUT_RULE");
  assert.equal(getRuleWhere().geographicEndpointId, "endpoint-lga-a");
  assert.equal(getRuleWhere().serviceZoneId, null);
});

test("canonical local payout blocks when LGA parcel serviceability is no longer effective", async () => {
  const { tx } = canonicalPayoutTx({ memberships: [] });
  const result = await assessPlatformDriverPayout({
    tx,
    leg: { id: "leg-pickup", type: "LOCAL_PICKUP", originServiceZoneId: "zone-a" },
    booking: canonicalBooking,
    packages: [{ id: "pkg-a", packageCategory: "other", weightGrams: 500 }],
    currency: "NGN", now: payoutNow,
  });
  assert.equal(result.status, "LGA_SERVICE_UNAVAILABLE");
});
