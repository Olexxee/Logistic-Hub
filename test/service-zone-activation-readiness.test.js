import test from "node:test";
import assert from "node:assert/strict";
import { assessParcelZoneActivationReadiness } from "../src/modules/geography/service-zone-activation-readiness.js";

const now = new Date("2026-11-17T12:00:00.000Z");
const boundary = { type: "Polygon", coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]] };
const overlappingBoundary = { type: "Polygon", coordinates: [[[3.5, 6.5], [4.5, 6.5], [4.5, 7.5], [3.5, 7.5], [3.5, 6.5]]] };
const zone = (overrides = {}) => ({
  id: "zone-1",
  boundaryGeoJson: boundary,
  state: { isActive: true, country: { isActive: true } },
  ...overrides,
});

function repository({ availability = { serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }, localPricing = { serviceType: "PARCEL_DELIVERY" }, globalPricing = null, activeZones = [] } = {}) {
  const candidate = {
    ...zone(),
    isActive: false,
    availability: availability ? [availability] : [],
    pricingRules: localPricing ? [localPricing] : [],
  };
  return {
    findActivationCandidates: async () => [candidate, ...activeZones],
    listEffectiveGlobalPricingRules: async () => globalPricing ? [globalPricing] : [],
  };
}

test("activation readiness accepts a valid boundary, effective parcel availability and effective pricing", async () => {
  const result = await assessParcelZoneActivationReadiness({ repository: repository(), zone: zone(), now });
  assert.equal(result.ready, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.boundaryStatus, "VALID");
});

test("activation readiness blocks missing or invalid boundaries", async () => {
  const missing = await assessParcelZoneActivationReadiness({ repository: repository(), zone: zone({ boundaryGeoJson: null }), now });
  const invalid = await assessParcelZoneActivationReadiness({ repository: repository(), zone: zone({ boundaryGeoJson: { type: "Polygon", coordinates: [] } }), now });
  assert.deepEqual(missing.blockers, ["BOUNDARY_MISSING"]);
  assert.deepEqual(invalid.blockers, ["BOUNDARY_INVALID"]);
});

test("activation readiness blocks inactive availability and missing effective pricing", async () => {
  const result = await assessParcelZoneActivationReadiness({
    repository: repository({ availability: { serviceType: "PARCEL_DELIVERY", isEnabled: false, startsAt: null, endsAt: null }, localPricing: null, globalPricing: null }),
    zone: zone(),
    now,
  });
  assert.deepEqual(result.blockers, ["SERVICE_AVAILABILITY_INACTIVE", "PRICING_UNAVAILABLE"]);
});

test("activation readiness accepts effective global pricing fallback", async () => {
  const result = await assessParcelZoneActivationReadiness({
    repository: repository({ localPricing: null, globalPricing: { serviceType: "PARCEL_DELIVERY" } }),
    zone: zone(),
    now,
  });
  assert.equal(result.ready, true);
});

test("activation readiness blocks overlap with an already-active service zone", async () => {
  const result = await assessParcelZoneActivationReadiness({
    repository: repository({ activeZones: [{ id: "zone-2", isActive: true, boundaryGeoJson: overlappingBoundary, state: { isActive: true, country: { isActive: true } }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }] }] }),
    zone: zone(),
    now,
  });
  assert.deepEqual(result.blockers, ["ACTIVE_ZONE_BOUNDARY_OVERLAP"]);
});

test("activation readiness skips invalid existing boundaries rather than masking the new zone's readiness", async () => {
  const result = await assessParcelZoneActivationReadiness({
    repository: repository({ activeZones: [{ id: "zone-2", isActive: true, boundaryGeoJson: { type: "Polygon", coordinates: [] }, state: { isActive: true, country: { isActive: true } }, availability: [] }] }),
    zone: zone(),
    now,
  });
  assert.equal(result.ready, true);
});

test("activation readiness does not block overlap with a zone that does not currently offer parcel delivery", async () => {
  const result = await assessParcelZoneActivationReadiness({
    repository: repository({ activeZones: [{ id: "zone-2", isActive: true, boundaryGeoJson: overlappingBoundary, state: { isActive: true, country: { isActive: true } }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: false, startsAt: null, endsAt: null }] }] }),
    zone: zone(),
    now,
  });
  assert.equal(result.ready, true);
});
