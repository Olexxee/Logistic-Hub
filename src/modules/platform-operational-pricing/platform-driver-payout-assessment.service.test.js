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
