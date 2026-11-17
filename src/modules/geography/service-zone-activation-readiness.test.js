import test from "node:test";
import assert from "node:assert/strict";
import { assessParcelZoneActivationReadiness } from "./service-zone-activation-readiness.js";

const now = new Date("2026-11-17T15:00:00.000Z");
const polygon = {
  type: "Polygon",
  coordinates: [[[3.0, 6.0], [3.2, 6.0], [3.2, 6.2], [3.0, 6.2], [3.0, 6.0]]],
};
const overlappingPolygon = {
  type: "Polygon",
  coordinates: [[[3.1, 6.1], [3.3, 6.1], [3.3, 6.3], [3.1, 6.3], [3.1, 6.1]]],
};
const baseZone = {
  id: "zone-a",
  name: "Zone A",
  state: { isActive: true, country: { isActive: true } },
  boundaryGeoJson: polygon,
};
const effectiveAvailability = { isEnabled: true, startsAt: null, endsAt: null };

function transaction({ availability = effectiveAvailability, localPricing = { id: "price-local" }, globalPricing = null, activeZones = [] } = {}) {
  return {
    serviceAvailability: {
      findUnique: async () => availability,
    },
    pricingRule: {
      findFirst: async ({ where }) => where.serviceZoneId === null ? globalPricing : localPricing,
    },
    serviceZone: {
      findMany: async () => activeZones,
    },
  };
}

test("blocks activation when no service-zone boundary exists", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction(),
    zone: { ...baseZone, boundaryGeoJson: null },
    now,
  });
  assert.equal(result.ready, false);
  assert.ok(result.blockers.includes("BOUNDARY_MISSING"));
});

test("blocks activation when parcel-delivery availability is not effective", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({ availability: { isEnabled: false, startsAt: null, endsAt: null } }),
    zone: baseZone,
    now,
  });
  assert.ok(result.blockers.includes("SERVICE_AVAILABILITY_INACTIVE"));
});

test("blocks activation when neither local nor global effective pricing exists", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({ localPricing: null, globalPricing: null }),
    zone: baseZone,
    now,
  });
  assert.ok(result.blockers.includes("PRICING_UNAVAILABLE"));
});

test("blocks activation when an active parcel zone overlaps the proposed boundary", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction({
      activeZones: [{
        id: "zone-b",
        boundaryGeoJson: overlappingPolygon,
        availability: [effectiveAvailability],
      }],
    }),
    zone: baseZone,
    now,
  });
  assert.ok(result.blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP"));
});

test("allows activation when geography, boundary, availability and pricing are ready", async () => {
  const result = await assessParcelZoneActivationReadiness({
    tx: transaction(),
    zone: baseZone,
    now,
  });
  assert.equal(result.ready, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.boundaryStatus, "VALID");
});
