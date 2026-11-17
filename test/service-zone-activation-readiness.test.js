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

function transaction({ availability = { isEnabled: true, startsAt: null, endsAt: null }, localPricing = { id: "local" }, globalPricing = null, activeZones = [] } = {}) {
  return {
    serviceAvailability: { findUnique: async () => availability },
    pricingRule: { findFirst: async ({ where }) => where.serviceZoneId === null ? globalPricing : localPricing },
    serviceZone: { findMany: async () => activeZones },
  };
}

test("activation readiness accepts a valid boundary, effective parcel availability and effective pricing", async () => {
  const result = await assessParcelZoneActivationReadiness({ tx: transaction(), zone: zone(), now });
  assert.equal(result.ready, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.boundaryStatus, "VALID");
});

test("activation readiness blocks missing or invalid boundaries", async () => {
  const missing = await assessParcelZoneActivationReadiness({ tx: transaction(), zone: zone({ boundaryGeoJson: null }), now });
  const invalid = await assessParcelZoneActivationReadiness({ tx: transaction(), zone: zone({ boundaryGeoJson: { type: "Polygon", coordinates: [] } }), now });
  assert.deepEqual(missing.blockers, ["BOUNDARY_MISSING"]);
  assert.deepEqual(invalid.blockers, ["BOUNDARY_INVALID"]);
});

test("activation readiness blocks inactive availability and missing effective pricing", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({ availability: { isEnabled: false }, localPricing: null, globalPricing: null }),
    zone: zone(),
    now,
  });
  assert.deepEqual(result.blockers, ["SERVICE_AVAILABILITY_INACTIVE", "PRICING_UNAVAILABLE"]);
});

test("activation readiness accepts effective global pricing fallback", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({ localPricing: null, globalPricing: { id: "global" } }),
    zone: zone(),
    now,
  });
  assert.equal(result.ready, true);
});

test("activation readiness blocks overlap with an already-active service zone", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({ activeZones: [{ id: "zone-2", boundaryGeoJson: overlappingBoundary, availability: [{ isEnabled: true, startsAt: null, endsAt: null }] }] }),
    zone: zone(),
    now,
  });
  assert.deepEqual(result.blockers, ["ACTIVE_ZONE_BOUNDARY_OVERLAP"]);
});

test("activation readiness skips invalid existing boundaries rather than masking the new zone's readiness", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({ activeZones: [{ id: "zone-2", boundaryGeoJson: { type: "Polygon", coordinates: [] } }] }),
    zone: zone(),
    now,
  });
  assert.equal(result.ready, true);
});

test("activation readiness does not block overlap with a zone that does not currently offer parcel delivery", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({ activeZones: [{ id: "zone-2", boundaryGeoJson: overlappingBoundary, availability: [{ isEnabled: false, startsAt: null, endsAt: null }] }] }),
    zone: zone(),
    now,
  });
  assert.equal(result.ready, true);
});
