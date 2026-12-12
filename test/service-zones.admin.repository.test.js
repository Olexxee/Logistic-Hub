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
  assert.equal(zoneQuery.include.pricingRules.where.effectiveFrom.lte, now);
  assert.equal(zoneQuery.include.pricingRules.where.serviceType, undefined);
  assert.equal(globalPricingQuery.where.serviceZoneId, null);
  assert.deepEqual(globalPricingQuery.where.serviceType.in, ["PARCEL_DELIVERY", "PASSENGER_RIDE"]);
  assert.equal(globalPricingQuery.select.serviceType, true);
  assert.equal(globalPricingQuery.where.effectiveFrom.lte, now);
});

test("route pricing zone options include inactive zones and expose boundary and activation inputs", async () => {
  let receivedArgs;
  const prismaClient = {
    serviceZone: {
      findMany: async args => {
        receivedArgs = args;
        return [];
      },
    },
  };
  const repository = createServiceZonesAdminRepository({ prismaClient });
  await repository.listRoutePricingOptions({ serviceType: "PARCEL_DELIVERY" });
  assert.deepEqual(receivedArgs.where, { state: { country: { code: "NG" } } });
  assert.equal(receivedArgs.select.boundaryGeoJson, true);
  assert.equal(receivedArgs.select.isActive, true);
  assert.deepEqual(receivedArgs.select.availability.where, { serviceType: "PARCEL_DELIVERY" });
});


test("active-zone overlap lookup includes selected-LGA associations for canonical validation", async () => {
  let receivedArgs;
  const prismaClient = {
    serviceZone: {
      findMany: async args => {
        receivedArgs = args;
        return [];
      },
    },
  };
  const repository = createServiceZonesAdminRepository({ prismaClient });
  await repository.listActiveZonesForService({
    excludeZoneId: "candidate-zone",
    serviceType: "PARCEL_DELIVERY",
  });
  assert.deepEqual(receivedArgs.include.lgaAssociations, { include: { lga: true } });
  assert.equal(receivedArgs.include.lga, true);
  assert.deepEqual(receivedArgs.include.availability.where, { serviceType: "PARCEL_DELIVERY" });
});
