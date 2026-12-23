import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";

const now = new Date("2026-10-31T12:00:00.000Z");
const effectiveParcel = [{ id: "availability-1", serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }];

function fixture({
  zoneActive = false,
  availability = effectiveParcel,
  pricingRules = [],
  activeZones = [],
  activeHubs = 0,
  stateExists = true,
  stateZoneRecordCount = 1,
} = {}) {
  const zone = {
    id: "zone-1", stateId: "state-1", lgaId: "legacy-lga", coverageScope: "SELECTED_LGAS",
    code: "ZONE1", name: "Legacy zone", isActive: zoneActive, boundaryGeoJson: null,
    state: { id: "state-1", code: "NG-XX", name: "Test State", isActive: true, country: { id: "country-1", isActive: true } },
    availability, lgaAssociations: [{ lgaId: "legacy-lga" }],
    pricingRules, coverage: [],
  };
  let updatedZone = null;
  let createdZone = null;
  let upsertedAvailability = null;
  const auditEvents = [];
  let updateCalls = 0;
  let transactionOptions = null;
  const tx = {
    serviceZone: {
      findUnique: async () => zone,
      findMany: async () => activeZones,
      findFirst: async () => null,
      count: async () => stateZoneRecordCount,
      update: async ({ data }) => { updateCalls++; updatedZone = { ...zone, ...data }; return updatedZone; },
      create: async ({ data }) => { createdZone = { ...data, id: "created-zone", state: zone.state, availability: [] }; return createdZone; },
    },
    state: { findUnique: async () => stateExists ? zone.state : null },
    pricingRule: { findMany: async () => pricingRules },
    hubPoint: { count: async () => activeHubs },
    serviceAvailability: {
      upsert: async ({ create, update }) => {
        upsertedAvailability = { id: "availability-1", ...create, ...update };
        return upsertedAvailability;
      },
    },
    operationalAuditEvent: { create: async ({ data }) => { auditEvents.push(data); return { id: "audit-1", ...data }; } },
  };
  const prismaClient = {
    ...tx,
    serviceZone: { ...tx.serviceZone, findMany: async () => [zone], count: async () => stateZoneRecordCount },
    pricingRule: { findMany: async () => [] },
    geographicCorridor: { findMany: async () => [] },
    platformRouteRate: { findMany: async () => [] },
    platformRouteAvailability: { findMany: async () => [] },
    $transaction: async (callback, options) => {
      transactionOptions = options;
      return callback(tx);
    },
  };
  return {
    service: createServiceZonesAdminService({ prismaClient, clock: () => now }),
    get updatedZone() { return updatedZone; },
    get createdZone() { return createdZone; },
    get upsertedAvailability() { return upsertedAvailability; },
    get auditEvents() { return auditEvents; },
    get updateCalls() { return updateCalls; },
    get transactionOptions() { return transactionOptions; },
  };
}

test("service-zone mutations use a bounded serializable transaction", async () => {
  const f = fixture();
  await f.service.update("zone-1", { name: "Updated State zone" }, "admin-1");
  assert.deepEqual(f.transactionOptions, { isolationLevel: "Serializable", maxWait: 5_000, timeout: 15_000 });
});

test("activation does not require a custom polygon or canonical mapping snapshot", async () => {
  const f = fixture({ availability: effectiveParcel });
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.deepEqual(f.auditEvents[0].metadata.regionActivation, { geographyActive: true, serviceReadinessDeferred: true });
});

test("region activation succeeds without any service availability configured", async () => {
  const f = fixture({ availability: [] });
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.deepEqual(f.auditEvents[0].metadata, {
    regionActivation: { geographyActive: true, serviceReadinessDeferred: true },
  });
});

test("region activation does not evaluate service availability windows", async () => {
  const f = fixture({ availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: new Date("2026-11-01T00:00:00.000Z"), endsAt: null }] });
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
});

test("parcel zone activation does not require a corridor tariff", async () => {
  const f = fixture();
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.deepEqual(f.auditEvents[0].metadata.regionActivation, { geographyActive: true, serviceReadinessDeferred: true });
});

test("region activation does not require service pricing", async () => {
  const f = fixture({
    availability: [{ id: "availability-1", serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }],
    pricingRules: [],
  });
  assert.equal((await f.service.setActive("zone-1", true, "admin-1")).isActive, true);
});

test("activation is blocked when legacy duplicate State-zone records require a dependency audit", async () => {
  const f = fixture({ stateZoneRecordCount: 2 });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "STATE_ZONE_CONSOLIDATION_REQUIRED", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
});

test("another active zone for the same State and service blocks activation", async () => {
  const f = fixture({
    activeZones: [{
      id: "zone-2", stateId: "state-1", code: "OLD-OSUN",
      state: { isActive: true, country: { isActive: true } },
      availability: effectiveParcel,
    }],
  });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "STATE_SERVICE_ZONE_ALREADY_ACTIVE", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
});

test("an active zone for another service still blocks a second zone in the same State", async () => {
  const f = fixture({
    activeZones: [{
      id: "zone-2", stateId: "state-1", code: "OTHER-SERVICE",
      state: { isActive: true, country: { isActive: true } },
      availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }],
    }],
  });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "STATE_SERVICE_ZONE_ALREADY_ACTIVE", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
});

test("an active zone in a different State does not block activation", async () => {
  const f = fixture({
    activeZones: [{
      id: "zone-2", stateId: "state-2", code: "OTHER",
      state: { isActive: true, country: { isActive: true } },
      availability: effectiveParcel,
    }],
  });
  assert.equal((await f.service.setActive("zone-1", true, "admin-1")).isActive, true);
});

test("deactivation is blocked while active hubs remain", async () => {
  const f = fixture({ zoneActive: true, activeHubs: 1 });
  await assert.rejects(f.service.setActive("zone-1", false, "admin-1"), { code: "ACTIVE_HUBS_EXIST", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
});

test("ordinary edits preserve legacy LGA metadata until dependency-audited consolidation", async () => {
  const f = fixture();
  const result = await f.service.update("zone-1", { name: "Osun State Zone" }, "admin-1");
  assert.equal(result.name, "Osun State Zone");
  assert.equal(result.lgaId, "legacy-lga");
  assert.equal(result.coverageScope, "SELECTED_LGAS");
  assert.equal(result.boundaryGeoJson, null);
});

test("creating a second service zone for a State is rejected", async () => {
  const f = fixture();
  // The service checks for a pre-existing State record before creating.
  const prisma = {
    state: { findUnique: async () => ({ id: "state-1", isActive: true, country: { isActive: true } }) },
    serviceZone: { findFirst: async () => ({ id: "existing", code: "EXISTING" }) },
    $transaction: async callback => callback({
      state: { findUnique: async () => ({ id: "state-1", isActive: true, country: { isActive: true } }) },
      serviceZone: { findFirst: async () => ({ id: "existing", code: "EXISTING" }) },
    }),
  };
  const service = createServiceZonesAdminService({ prismaClient: prisma, clock: () => now });
  await assert.rejects(service.create({ stateId: "state-1", code: "NEW", name: "New State Zone" }, "admin-1"),
    { code: "STATE_SERVICE_ZONE_EXISTS", statusCode: 409 });
});

test("readiness does not report missing polygons or canonical mappings as blockers", async () => {
  const f = fixture({ zoneActive: true });
  const report = await f.service.listReadiness("PARCEL_DELIVERY");
  assert.equal(report.zones[0].boundary.status, "NOT_REQUIRED");
  assert.equal(report.zones[0].canonicalAdministrativeContainment.status, "NOT_REQUIRED");
  assert.equal(report.zones[0].blockers.includes("BOUNDARY_MISSING"), false);
});

test("State zone creation atomically configures multiple selected services", async () => {
  const state = { id: "state-1", code: "NG-XX", name: "Test State", isActive: true, country: { id: "country-1", isActive: true } };
  const created = { id: "zone-new", stateId: state.id, code: "NG-XX", name: "Test State", isActive: false, state, availability: [] };
  const configured = [];
  const audits = [];
  const tx = {
    state: { findUnique: async () => state },
    serviceZone: {
      findFirst: async () => null,
      create: async () => created,
      findUnique: async () => ({ ...created, availability: configured }),
    },
    serviceAvailability: {
      upsert: async ({ create }) => {
        const row = { id: "availability-" + create.serviceType, ...create };
        configured.push(row);
        return row;
      },
    },
    operationalAuditEvent: { create: async ({ data }) => { audits.push(data); return data; } },
  };
  const prisma = { $transaction: async callback => callback(tx) };
  const service = createServiceZonesAdminService({ prismaClient: prisma, clock: () => now });
  const result = await service.create({
    stateId: state.id, code: "NG-XX", name: "Test State",
    availability: [
      { serviceType: "PARCEL_DELIVERY", isEnabled: true },
      { serviceType: "HUB_POINT", isEnabled: true },
      { serviceType: "BUSINESS_LOGISTICS", isEnabled: true },
    ],
  }, "admin-1");
  assert.deepEqual(result.availability.map(item => item.serviceType), ["PARCEL_DELIVERY", "HUB_POINT", "BUSINESS_LOGISTICS"]);
  assert.equal(configured.length, 3);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].metadata.configuredServices.length, 3);
});

test("passenger ride pricing creates an audited immutable versioned zone rule", async () => {
  const previous = {
    id: "ride-pricing-v1", serviceZoneId: "zone-1", serviceType: "PASSENGER_RIDE",
    currency: "NGN", fixedConnectionFeeMinor: 15000n, minimumDriverFareMinor: 30000n,
    baseFareMinor: 0n, perKmMinor: 0n, perMinuteMinor: 0n, version: 1, isActive: true,
  };
  let createdInput = null;
  let deactivated = false;
  const audits = [];
  const tx = {
    serviceZone: { findUnique: async () => ({ id: "zone-1", state: { isActive: true, country: { isActive: true } }, availability: [] }) },
    pricingRule: {
      findMany: async () => [previous],
      updateMany: async () => { deactivated = true; return { count: 1 }; },
      create: async ({ data }) => { createdInput = data; return { id: "ride-pricing-v2", ...data }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { audits.push(data); return data; } },
  };
  const prisma = { $transaction: async callback => callback(tx) };
  const service = createServiceZonesAdminService({ prismaClient: prisma, clock: () => now });
  const result = await service.setRidePricing("zone-1", {
    currency: "NGN", fixedConnectionFeeMinor: "25000", minimumDriverFareMinor: "50000",
  }, "admin-1");
  assert.equal(deactivated, true);
  assert.equal(createdInput.version, 2);
  assert.equal(createdInput.fixedConnectionFeeMinor, 25000n);
  assert.equal(createdInput.minimumDriverFareMinor, 50000n);
  assert.equal(createdInput.isActive, true);
  assert.equal(result.fixedConnectionFeeMinor, "25000");
  assert.equal(audits[0].action, "SERVICE_ZONE_RIDE_PRICING_UPDATED");
  assert.equal(audits[0].before.version, 1);
  assert.equal(audits[0].after.version, 2);
});

test("multiple service availability changes are saved and audited in one transaction", async () => {
  const rows = [];
  const audits = [];
  const zone = {
    id: "zone-1", stateId: "state-1", isActive: false,
    state: { isActive: true, country: { isActive: true } },
    availability: [],
  };
  const tx = {
    serviceZone: { findUnique: async () => ({ ...zone, availability: [...rows] }) },
    serviceAvailability: {
      upsert: async ({ create, update }) => {
        const existing = rows.find(item => item.serviceType === create.serviceType);
        if (existing) Object.assign(existing, update);
        else rows.push({ id: "availability-" + create.serviceType, ...create });
        return rows.find(item => item.serviceType === create.serviceType);
      },
    },
    operationalAuditEvent: { create: async ({ data }) => { audits.push(data); return data; } },
  };
  const prisma = { $transaction: async callback => callback(tx) };
  const service = createServiceZonesAdminService({ prismaClient: prisma, clock: () => now });
  const result = await service.setAvailabilities("zone-1", [
    { serviceType: "PARCEL_DELIVERY", isEnabled: true },
    { serviceType: "HUB_POINT", isEnabled: true },
    { serviceType: "BUSINESS_LOGISTICS", isEnabled: true },
  ], "admin-1");
  assert.deepEqual(result.availability.map(item => item.serviceType), ["PARCEL_DELIVERY", "HUB_POINT", "BUSINESS_LOGISTICS"]);
  assert.equal(result.availability.every(item => item.isEnabled), true);
  assert.equal(audits.length, 3);
  assert.equal(audits.every(item => item.metadata.batchUpdated === true), true);
});


test("LGA service activation succeeds without a State-level Passenger Ride price", async () => {
  const zone = {
    id: "zone-1",
    stateId: "state-1",
    isActive: true,
    state: { id: "state-1", isActive: true, country: { isActive: true } },
  };
  const membership = {
    serviceZoneId: "zone-1",
    lgaId: "lga-1",
    lga: { id: "lga-1", code: "NG-XX-01", name: "Test LGA" },
    serviceAvailabilities: [],
  };
  const audits = [];
  let upserted = null;
  let pricingLookups = 0;
  const tx = {
    serviceZone: { findUnique: async () => zone },
    serviceZoneLga: { findUnique: async () => membership },
    lgaServiceAvailability: {
      upsert: async ({ create, update }) => {
        upserted = { id: "lga-service-1", ...create, ...update };
        return upserted;
      },
    },
    pricingRule: { findMany: async () => { pricingLookups += 1; return []; } },
    operationalAuditEvent: { create: async ({ data }) => { audits.push(data); return data; } },
  };
  const prisma = { $transaction: async callback => callback(tx) };
  const service = createServiceZonesAdminService({ prismaClient: prisma, clock: () => now });
  const result = await service.setLgaServiceAvailabilities("zone-1", "lga-1", [
    { serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null },
  ], "admin-1");
  assert.equal(result.services[0].serviceType, "PASSENGER_RIDE");
  assert.equal(result.services[0].isEnabled, true);
  assert.equal(upserted.isEnabled, true);
  assert.equal(pricingLookups, 0);
  assert.equal(audits[0].action, "LGA_SERVICE_AVAILABILITY_UPDATED");
});
