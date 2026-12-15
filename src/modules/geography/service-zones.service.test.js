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

test("public listing includes State service zones without custom polygons", async () => {
  const { service } = makeService({
    zones: [zone({ boundaryGeoJson: null, lga: null, state: { id: "state-1", code: "NG-OS", name: "Osun", lgas: [{ id: "lga-1", code: "OS-01", name: "Ife South" }], country: { code: "NG", name: "Nigeria" } } })],
  });
  const result = await service.listActive({});
  assert.deepEqual(result.map(item => item.id), ["zone-1"]);
  assert.equal(result[0].lgas.length, 1);
  assert.equal(result[0].legacyLgaScoped, false);
});

test("public parcel listing does not require legacy zone or global PricingRule records", async () => {
  const { service, calls } = makeService({ pricingRules: [] });
  const result = await service.listActive({ serviceType: "PARCEL_DELIVERY" });
  assert.deepEqual(calls.zoneQuery.where.availability.some.AND[1], { OR: [{ endsAt: null }, { endsAt: { gt: now } }] });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].services.map((item) => item.serviceType), ["PARCEL_DELIVERY"]);
  assert.equal(calls.pricingQuery, null);
});

test("public listing requires PricingRule only for passenger rides", async () => {
  const { service } = makeService({
    zones: [zone({ availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }] })],
    pricingRules: [],
  });
  assert.deepEqual(await service.listActive({ serviceType: "PASSENGER_RIDE" }), []);
});

test("public listing still accepts effective zone-specific pricing for legacy-priced services", async () => {
  const { service } = makeService({
    zones: [zone({ availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }] })],
    pricingRules: [{ serviceZoneId: "zone-1", serviceType: "PASSENGER_RIDE" }],
  });

  const result = await service.listActive({ serviceType: "PASSENGER_RIDE" });

  assert.equal(result.length, 1);
  assert.deepEqual(result[0].services.map((item) => item.serviceType), ["PASSENGER_RIDE"]);
});

test("public listing still accepts effective global pricing for legacy-priced services", async () => {
  const { service } = makeService({
    zones: [zone({ availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }] })],
    pricingRules: [{ serviceZoneId: null, serviceType: "PASSENGER_RIDE" }],
  });

  assert.equal((await service.listActive({ serviceType: "PASSENGER_RIDE" })).length, 1);
});

test("public listing does not expose a legacy-priced service whose only pricing is for another service type", async () => {
  const { service } = makeService({
    zones: [zone({ availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }] })],
    pricingRules: [{ serviceZoneId: "zone-1", serviceType: "BUSINESS_LOGISTICS" }],
  });

  assert.deepEqual(await service.listActive({ serviceType: "PASSENGER_RIDE" }), []);
});

test("public listing returns early without querying pricing when no active zones exist", async () => {
  const { service, calls } = makeService({ zones: [] });

  assert.deepEqual(await service.listActive({}), []);
  assert.equal(calls.pricingQuery, null);
});

test("public listing exposes enabled hub and business services without legacy ride PricingRule records", async () => {
  const { service, calls } = makeService({
    zones: [zone({ availability: [
      { serviceType: "HUB_POINT", isEnabled: true, startsAt: null, endsAt: null },
      { serviceType: "BUSINESS_LOGISTICS", isEnabled: true, startsAt: null, endsAt: null },
    ] })],
    pricingRules: [],
  });
  const result = await service.listActive({});
  assert.deepEqual(result[0].services.map(item => item.serviceType), ["HUB_POINT", "BUSINESS_LOGISTICS"]);
  assert.equal(calls.pricingQuery, null);
});
