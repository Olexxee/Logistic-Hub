import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminRepository } from "../src/modules/geography/service-zones.admin.repository.js";

test("readiness repository loads enabled-service inputs and effective prices across service types", async () => {
  const calls = [];
  const prismaClient = {
    serviceZone: { findMany: async args => { calls.push(["zones", args]); return []; } },
    pricingRule: { findMany: async args => { calls.push(["global-pricing", args]); return []; } },
  };
  const repository = createServiceZonesAdminRepository({ prismaClient });
  const now = new Date("2026-11-09T12:00:00.000Z");
  await repository.listReadiness({ serviceType: "PARCEL_DELIVERY", now });
  await repository.listGlobalPricingRules({ serviceTypes: ["PARCEL_DELIVERY", "PASSENGER_RIDE"], now });
  const zoneQuery = calls.find(([kind]) => kind === "zones")[1];
  const globalPricingQuery = calls.find(([kind]) => kind === "global-pricing")[1];
  assert.equal(zoneQuery.include.availability.select.isEnabled, true);
  assert.deepEqual(zoneQuery.include.coverage.where, { isEnabled: true });
  assert.deepEqual(zoneQuery.include.lgaAssociations.orderBy, { lga: { name: "asc" } });
  assert.equal(zoneQuery.include.lgaAssociations.include.lga.select.name, true);
  assert.equal(zoneQuery.include.lgaAssociations.include.serviceAvailabilities.select.isEnabled, true);
  assert.equal(zoneQuery.include.pricingRules.where.effectiveFrom.lte, now);
  assert.equal(zoneQuery.include.pricingRules.where.serviceType, undefined);
  assert.equal(globalPricingQuery.where.serviceZoneId, null);
  assert.deepEqual(globalPricingQuery.where.serviceType.in, ["PARCEL_DELIVERY", "PASSENGER_RIDE"]);
  assert.equal(globalPricingQuery.select.serviceType, true);
  assert.equal(globalPricingQuery.where.effectiveFrom.lte, now);
});

test("route pricing zone options do not load custom boundary or LGA scope data", async () => {
  let receivedArgs;
  const prismaClient = { serviceZone: { findMany: async args => { receivedArgs = args; return []; } } };
  const repository = createServiceZonesAdminRepository({ prismaClient });
  await repository.listRoutePricingOptions({ serviceType: "PARCEL_DELIVERY" });
  assert.deepEqual(receivedArgs.where, { state: { country: { code: "NG" } } });
  assert.equal(receivedArgs.select.boundaryGeoJson, undefined);
  assert.equal(receivedArgs.select.lgaAssociations, undefined);
  assert.equal(receivedArgs.select.isActive, true);
  assert.deepEqual(receivedArgs.select.availability.where, { serviceType: "PARCEL_DELIVERY" });
});

test("active-zone lookup loads State identity and service availability only", async () => {
  let receivedArgs;
  const prismaClient = { serviceZone: { findMany: async args => { receivedArgs = args; return []; } } };
  const repository = createServiceZonesAdminRepository({ prismaClient });
  await repository.listActiveZonesForService({ excludeZoneId: "candidate-zone", serviceType: "PARCEL_DELIVERY" });
  assert.equal(receivedArgs.where.id.not, "candidate-zone");
  assert.equal(receivedArgs.include.state.include.country, true);
  assert.equal(receivedArgs.include.availability, true);
  assert.equal(receivedArgs.include.lgaAssociations, undefined);
});


test("canonical readiness queries include endpoint geography and corridor-scoped commercial records", async () => {
  const calls = [];
  const prismaClient = {
    geographicCorridor: { findMany: async args => { calls.push(["corridors", args]); return []; } },
    platformRouteRate: { findMany: async args => { calls.push(["rates", args]); return []; } },
    platformRouteAvailability: { findMany: async args => { calls.push(["availability", args]); return []; } },
  };
  const repository = createServiceZonesAdminRepository({ prismaClient });
  await repository.listCanonicalCorridorsForReadiness({ serviceType: "PARCEL_DELIVERY" });
  await repository.listCanonicalPlatformRouteRates({ corridorIds: ["corridor-1"] });
  await repository.listCanonicalPlatformRouteAvailability({ corridorIds: ["corridor-1"] });
  const corridorQuery = calls.find(([kind]) => kind === "corridors")[1];
  const rateQuery = calls.find(([kind]) => kind === "rates")[1];
  const availabilityQuery = calls.find(([kind]) => kind === "availability")[1];
  assert.deepEqual(corridorQuery.where, { serviceType: "PARCEL_DELIVERY" });
  assert.equal(corridorQuery.include.originEndpoint.include.state.select.country.select.isActive, true);
  assert.equal(corridorQuery.include.originEndpoint.include.lga.select.stateId, true);
  assert.deepEqual(rateQuery.where, { geographicCorridorId: { in: ["corridor-1"] }, serviceType: "PARCEL_DELIVERY" });
  assert.deepEqual(availabilityQuery.where, { geographicCorridorId: { in: ["corridor-1"] }, serviceType: "PARCEL_DELIVERY" });
});

test("canonical readiness skips rate and availability queries when there are no corridor IDs", async () => {
  let rateCalled = false;
  let availabilityCalled = false;
  const repository = createServiceZonesAdminRepository({
    prismaClient: {
      platformRouteRate: { findMany: async () => { rateCalled = true; return []; } },
      platformRouteAvailability: { findMany: async () => { availabilityCalled = true; return []; } },
    },
  });
  assert.deepEqual(await repository.listCanonicalPlatformRouteRates({ corridorIds: [] }), []);
  assert.deepEqual(await repository.listCanonicalPlatformRouteAvailability({ corridorIds: [] }), []);
  assert.equal(rateCalled, false);
  assert.equal(availabilityCalled, false);
});
