import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";

const now = new Date("2026-12-15T12:00:00.000Z");

function fixture({ zoneActive = true, validLgaIds = ["lga-1", "lga-2"], pricing = [] } = {}) {
  const zone = {
    id: "zone-1", stateId: "state-1", isActive: zoneActive,
    state: { id: "state-1", isActive: true, country: { isActive: true } },
    availability: [], lgaAssociations: [], pricingRules: [],
  };
  const memberships = new Map();
  const audits = [];
  const writes = [];
  const tx = {
    serviceZone: { findUnique: async () => zone },
    lGA: { findMany: async ({ where }) => validLgaIds.filter(id => where.id.in.includes(id)).map(id => ({ id })) },
    serviceZoneLga: {
      findUnique: async ({ where }) => memberships.get(where.serviceZoneId_lgaId.serviceZoneId + ":" + where.serviceZoneId_lgaId.lgaId) ?? null,
      upsert: async ({ create }) => {
        const key = create.serviceZoneId + ":" + create.lgaId;
        if (!memberships.has(key)) {
          const value = { ...create, lga: { id: create.lgaId, code: create.lgaId.toUpperCase(), name: create.lgaId }, serviceAvailabilities: [] };
          memberships.set(key, value);
          writes.push({ type: "membership", value });
        }
        return memberships.get(key);
      },
      findMany: async ({ where }) => [...memberships.values()].filter(item => item.serviceZoneId === where.serviceZoneId),
    },
    lgaServiceAvailability: {
      upsert: async ({ create, update }) => {
        const membership = memberships.get(create.serviceZoneId + ":" + create.lgaId);
        let row = membership.serviceAvailabilities.find(item => item.serviceType === create.serviceType);
        if (row) Object.assign(row, update);
        else {
          row = { id: "lga-service-" + create.serviceType, ...create };
          membership.serviceAvailabilities.push(row);
        }
        writes.push({ type: "service", value: row });
        return row;
      },
    },
    pricingRule: { findMany: async () => pricing },
    operationalAuditEvent: { create: async ({ data }) => { audits.push(data); return data; } },
  };
  const prismaClient = {
    ...tx,
    $transaction: async callback => callback(tx),
  };
  return {
    service: createServiceZonesAdminService({ prismaClient, clock: () => now }),
    memberships, audits, writes,
  };
}

test("selected LGAs are constrained to the State and audited", async () => {
  const f = fixture();
  const result = await f.service.addSelectedLgas("zone-1", ["lga-1", "lga-2"], "admin-1");
  assert.deepEqual(result.items.map(item => item.lgaId), ["lga-1", "lga-2"]);
  assert.equal(f.audits.length, 2);
  assert.equal(f.audits.every(item => item.action === "SERVICE_ZONE_LGA_SELECTED"), true);
});

test("foreign-State LGA selection is rejected before membership writes", async () => {
  const f = fixture({ validLgaIds: ["lga-1"] });
  await assert.rejects(
    f.service.addSelectedLgas("zone-1", ["lga-1", "foreign-lga"], "admin-1"),
    { code: "LGA_STATE_MISMATCH", statusCode: 409 },
  );
  assert.equal(f.writes.length, 0);
});

test("LGAs cannot be selected before State region activation", async () => {
  const f = fixture({ zoneActive: false });
  await assert.rejects(
    f.service.addSelectedLgas("zone-1", ["lga-1"], "admin-1"),
    { code: "SERVICE_ZONE_INACTIVE", statusCode: 409 },
  );
});

test("multiple independent services can be activated for one selected LGA", async () => {
  const f = fixture();
  await f.service.addSelectedLgas("zone-1", ["lga-1"], "admin-1");
  const result = await f.service.setLgaServiceAvailabilities("zone-1", "lga-1", [
    { serviceType: "PARCEL_DELIVERY", isEnabled: true },
    { serviceType: "HUB_POINT", isEnabled: true },
    { serviceType: "BUSINESS_LOGISTICS", isEnabled: true },
  ], "admin-1");
  assert.deepEqual(result.services.map(item => item.serviceType), [
    "PARCEL_DELIVERY", "HUB_POINT", "BUSINESS_LOGISTICS",
  ]);
  assert.equal(result.services.every(item => item.isEnabled), true);
  assert.equal(f.audits.filter(item => item.action === "LGA_SERVICE_AVAILABILITY_UPDATED").length, 3);
});

test("service activation is rejected for an LGA that is not selected", async () => {
  const f = fixture();
  await assert.rejects(
    f.service.setLgaServiceAvailabilities("zone-1", "lga-1", [
      { serviceType: "PARCEL_DELIVERY", isEnabled: true },
    ], "admin-1"),
    { code: "LGA_NOT_SELECTED", statusCode: 409 },
  );
});

test("Passenger Ride activation does not require State-level pricing", async () => {
  const f = fixture();
  await f.service.addSelectedLgas("zone-1", ["lga-1"], "admin-1");
  const result = await f.service.setLgaServiceAvailabilities("zone-1", "lga-1", [
    { serviceType: "PASSENGER_RIDE", isEnabled: true },
  ], "admin-1");
  assert.equal(result.services[0].serviceType, "PASSENGER_RIDE");
  assert.equal(result.services[0].isEnabled, true);
  assert.equal(f.writes.filter(item => item.type === "service").length, 1);
});
