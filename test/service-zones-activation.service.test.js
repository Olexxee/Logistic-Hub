import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";

const now = new Date("2026-11-17T12:00:00.000Z");
const boundary = { type: "Polygon", coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]] };

function fixture({ boundaryGeoJson = boundary, availability = { isEnabled: true, startsAt: null, endsAt: null }, localPricing = { id: "pricing-1" } } = {}) {
  const zone = {
    id: "zone-1", stateId: "state-1", lgaId: null, code: "ZONE1", name: "Central Zone",
    isActive: false, boundaryGeoJson,
    state: { id: "state-1", isActive: true, country: { id: "country-1", isActive: true } },
    availability: [],
  };
  let updated = null;
  const auditEvents = [];
  const tx = {
    serviceZone: {
      findUnique: async () => zone,
      update: async ({ data }) => { updated = { ...zone, ...data }; return updated; },
      findMany: async () => [{ ...zone, availability: availability ? [{ serviceType: "PARCEL_DELIVERY", ...availability }] : [], pricingRules: localPricing ? [{ serviceType: "PARCEL_DELIVERY" }] : [] }],
    },
    serviceAvailability: {
      findUnique: async () => availability,
      upsert: async ({ create, update }) => ({ id: "availability-1", ...create, ...update }),
    },
    pricingRule: { findMany: async () => [] },
    hubPoint: { count: async () => 0 },
    operationalAuditEvent: { create: async ({ data }) => { auditEvents.push(data); return data; } },
  };
  const prismaClient = {
    serviceZone: { findMany: async () => [] },
    $transaction: async (callback) => callback(tx),
  };
  return {
    service: createServiceZonesAdminService({ prismaClient, clock: () => now }),
    get updated() { return updated; },
    auditEvents,
  };
}

test("service activation is persisted and audited only after parcel readiness passes", async () => {
  const f = fixture();
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.equal(f.updated.isActive, true);
  assert.equal(f.auditEvents.length, 1);
  assert.equal(f.auditEvents[0].metadata.activationReadiness.serviceType, "PARCEL_DELIVERY");
  assert.deepEqual(f.auditEvents[0].metadata.activationReadiness.blockers, []);
});

test("service activation fails closed and does not update or audit an unready zone", async () => {
  const f = fixture({ boundaryGeoJson: null });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), {
    code: "SERVICE_ZONE_NOT_READY",
    statusCode: 409,
    details: ["BOUNDARY_MISSING"],
  });
  assert.equal(f.updated, null);
  assert.equal(f.auditEvents.length, 0);
});

test("service availability can be configured before zone activation", async () => {
  const f = fixture();
  const result = await f.service.setAvailability("zone-1", {
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    startsAt: null,
    endsAt: null,
    config: null,
  }, "admin-1");
  assert.equal(result.isEnabled, true);
  assert.equal(f.updated, null);
  assert.equal(f.auditEvents.length, 1);
  assert.equal(f.auditEvents[0].action, "SERVICE_ZONE_AVAILABILITY_UPDATED");
});
