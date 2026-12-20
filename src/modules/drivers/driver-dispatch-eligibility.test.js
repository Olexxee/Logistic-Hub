import test from "node:test";
import assert from "node:assert/strict";
import { driverServiceEligibilityWhere } from "./driver-dispatch-eligibility.js";

test("dispatch eligibility requires explicit availability for the requested service", () => {
  const where = driverServiceEligibilityWhere({
    serviceType: "PARCEL_DELIVERY",
    requiredLgaIds: ["lga-pickup", "lga-destination"],
  });
  assert.deepEqual(where.AND[0], {
    serviceAvailability: { some: { serviceType: "PARCEL_DELIVERY", isAvailable: true } },
  });
});

test("dispatch eligibility requires enabled coverage for every distinct endpoint LGA", () => {
  const where = driverServiceEligibilityWhere({
    serviceType: "PASSENGER_RIDE",
    requiredLgaIds: ["same-lga", "same-lga"],
  });
  assert.equal(where.AND.length, 2);
  assert.deepEqual(where.AND[1], {
    lgaCoverage: { some: { serviceType: "PASSENGER_RIDE", lgaId: "same-lga", isEnabled: true } },
  });
});

test("missing service or endpoint LGA fails closed", () => {
  assert.deepEqual(driverServiceEligibilityWhere({
    serviceType: "PARCEL_DELIVERY",
    requiredLgaIds: ["lga-1", null],
  }), { id: { in: [] } });
  assert.deepEqual(driverServiceEligibilityWhere({
    serviceType: "PARCEL_DELIVERY",
    requiredLgaIds: [],
  }), { id: { in: [] } });
});
