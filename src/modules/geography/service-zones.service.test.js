import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesService } from "./service-zones.service.js";

const now = new Date("2026-11-18T12:00:00.000Z");
const boundary = {
  type: "Polygon",
  coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]],
};
const zone = (overrides = {}) => ({
  id: "zone-1",
  code: "ZONE-1",
  name: "Test Zone",
  boundaryGeoJson: boundary,
  state: { code: "NG-OS", name: "Osun", country: { code: "NG", name: "Nigeria" } },
  lga: { code: "ife-south", name: "Ife South" },
  availability: [{
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    startsAt: null,
    endsAt: null,
  }],
  ...overrides,
});

function makeService({ zones = [zone()], pricingRules = [] } = {}) {
  const calls = { zoneQuery: null, pricingQuery: null };
  const prismaClient = {
    serviceZone: {
      findMany: async (args) => {
        calls.zoneQuery = args;
        return zones;
      },
    },
    pricingRule: {
      findMany: async (args) => {
        calls.pricingQuery = args;
        return pricingRules;
      },
    },
  };
  return { service: createServiceZonesService({ prismaClient, clock: () => now }), calls };
}

test("public listing excludes active zones without a valid boundary", async () => {
  const { service } = makeService({
    zones: [zone(), zone({ id: "missing", boundaryGeoJson: null })],
    pricingRules: [{ serviceZoneId: "zone-1", serviceType: "PARCEL_DELIVERY" }],
  });

  const result = await service.listActive({});

  assert.deepEqual(result.map((item) => item.id), ["zone-1"]);
});

test("public parcel listing does not require legacy zone or global PricingRule records", async () => {
  const { service, calls } = makeService({ pricingRules: [] });
  const result = await service.listActive({ serviceType: "PARCEL_DELIVERY" });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].services.map((item) => item.serviceType), ["PARCEL_DELIVERY"]);
  assert.equal(calls.pricingQuery, null);
});

test("public listing still requires legacy pricing for non-parcel services", async () => {
  const { service } = makeService({
    zones: [zone({ availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }] })],
    pricingRules: [],
  });
  assert.deepEqual(await service.listActive({ serviceType: "PASSENGER_RIDE" }), []);
});

test("public listing accepts an effective zone-specific pricing rule", async () => {
  const { service } = makeService({
    pricingRules: [{ serviceZoneId: "zone-1", serviceType: "PARCEL_DELIVERY" }],
  });

  const result = await service.listActive({});

  assert.equal(result.length, 1);
  assert.deepEqual(result[0].services.map((item) => item.serviceType), ["PARCEL_DELIVERY"]);
});

test("public listing accepts an effective global pricing rule", async () => {
  const { service } = makeService({
    pricingRules: [{ serviceZoneId: null, serviceType: "PARCEL_DELIVERY" }],
  });

  assert.equal((await service.listActive({})).length, 1);
});

test("public listing does not expose a service whose only pricing is for another service type", async () => {
  const { service } = makeService({
    pricingRules: [{ serviceZoneId: "zone-1", serviceType: "PASSENGER_RIDE" }],
  });

  assert.deepEqual(await service.listActive({}), []);
});

test("public listing returns early without querying pricing when no active zones exist", async () => {
  const { service, calls } = makeService({ zones: [] });

  assert.deepEqual(await service.listActive({}), []);
  assert.equal(calls.pricingQuery, null);
});
