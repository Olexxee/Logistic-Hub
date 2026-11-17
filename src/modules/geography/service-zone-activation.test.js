import test from "node:test";
import assert from "node:assert/strict";
import { assessServiceZoneActivation } from "./service-zone-activation.js";

const square = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
const polygon = { type: "Polygon", coordinates: [square] };
const now = new Date("2026-11-17T12:00:00.000Z");
const zone = (overrides = {}) => ({
  id: "zone-1",
  boundaryGeoJson: polygon,
  state: { isActive: true, country: { isActive: true } },
  availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
  pricingRules: [{ serviceType: "PARCEL_DELIVERY" }],
  ...overrides,
});

test("allows activation when boundary, geography, effective availability and pricing are ready", () => {
  const result = assessServiceZoneActivation({ zone: zone(), activeZones: [], globalPricingRules: [], now });
  assert.equal(result.allowed, true);
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.eligibleServiceTypes, ["PARCEL_DELIVERY"]);
});

test("blocks activation when boundary is missing or invalid", () => {
  const missing = assessServiceZoneActivation({ zone: zone({ boundaryGeoJson: null }), activeZones: [], globalPricingRules: [], now });
  assert.equal(missing.allowed, false);
  assert.ok(missing.blockers.includes("BOUNDARY_MISSING"));

  const invalid = assessServiceZoneActivation({ zone: zone({ boundaryGeoJson: { type: "Point", coordinates: [0, 0] } }), activeZones: [], globalPricingRules: [], now });
  assert.ok(invalid.blockers.includes("BOUNDARY_INVALID"));
});

test("blocks activation when parent geography or service availability is inactive", () => {
  const result = assessServiceZoneActivation({
    zone: zone({ state: { isActive: false, country: { isActive: true } }, availability: [] }),
    activeZones: [], globalPricingRules: [], now,
  });
  assert.ok(result.blockers.includes("GEOGRAPHY_INACTIVE"));
  assert.ok(result.blockers.includes("SERVICE_AVAILABILITY_INACTIVE"));
});

test("blocks priceable services without effective local or global pricing", () => {
  const localMissing = assessServiceZoneActivation({ zone: zone({ pricingRules: [] }), activeZones: [], globalPricingRules: [], now });
  assert.ok(localMissing.blockers.includes("PRICING_UNAVAILABLE:PARCEL_DELIVERY"));

  const globalFallback = assessServiceZoneActivation({ zone: zone({ pricingRules: [] }), activeZones: [], globalPricingRules: [{ serviceType: "PARCEL_DELIVERY" }], now });
  assert.equal(globalFallback.allowed, true);
});

test("blocks overlapping active zones only when they share an effective service", () => {
  const overlapping = zone({ id: "zone-2" });
  const result = assessServiceZoneActivation({ zone: zone(), activeZones: [overlapping], globalPricingRules: [], now });
  assert.ok(result.blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP"));

  const notShared = { ...overlapping, availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true }] };
  const noConflict = assessServiceZoneActivation({ zone: zone(), activeZones: [notShared], globalPricingRules: [], now });
  assert.equal(noConflict.allowed, true);
});

test("ignores expired or not-yet-effective availability and pricing must be service-specific", () => {
  const result = assessServiceZoneActivation({
    zone: zone({ availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: new Date("2026-11-18T00:00:00Z"), endsAt: null }] }),
    activeZones: [], globalPricingRules: [], now,
  });
  assert.ok(result.blockers.includes("SERVICE_AVAILABILITY_INACTIVE"));
});
