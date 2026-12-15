import test from "node:test";
import assert from "node:assert/strict";
import {
  createServiceZoneAdminSchema,
  serviceZoneRidePricingAdminSchema,
} from "./service-zones.admin.validators.js";

test("State zone creation accepts multiple distinct enabled services", () => {
  const result = createServiceZoneAdminSchema.safeParse({
    stateId: "state-1", code: "NG-OS", name: "Osun",
    availability: [
      { serviceType: "PARCEL_DELIVERY", isEnabled: true },
      { serviceType: "PASSENGER_RIDE", isEnabled: true },
      { serviceType: "HUB_POINT", isEnabled: true },
    ],
  });
  assert.equal(result.success, true);
});

test("State zone creation rejects duplicate service types", () => {
  const result = createServiceZoneAdminSchema.safeParse({
    stateId: "state-1", code: "NG-OS", name: "Osun",
    availability: [
      { serviceType: "PARCEL_DELIVERY", isEnabled: true },
      { serviceType: "PARCEL_DELIVERY", isEnabled: true },
    ],
  });
  assert.equal(result.success, false);
});

test("passenger ride pricing accepts integer minor-unit amounts only", () => {
  assert.equal(serviceZoneRidePricingAdminSchema.safeParse({
    currency: "NGN", fixedConnectionFeeMinor: "25000", minimumDriverFareMinor: "50000",
  }).success, true);
  assert.equal(serviceZoneRidePricingAdminSchema.safeParse({
    currency: "NGN", fixedConnectionFeeMinor: "250.00", minimumDriverFareMinor: "50000",
  }).success, false);
});
