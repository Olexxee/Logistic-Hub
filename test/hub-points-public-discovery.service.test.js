import test from "node:test";
import assert from "node:assert/strict";
import { createHubPointsService } from "../src/modules/hub-points/hub-points.service.js";

test("public hub discovery requires explicit parcel actions and eligible partner ownership", async () => {
  let args;
  const point = {
    id: "hub-1",
    name: "Ikeja Parcel Hub",
    address: "12 Allen Avenue, Ikeja",
    latitude: "6.6000000",
    longitude: "3.3500000",
    openingHours: { MONDAY: [{ opensAt: "08:00", closesAt: "18:00" }] },
    acceptedParcelTypes: ["DOCUMENTS"],
    operatorPhone: "+2348000000000",
    capacityConfig: { maxParcels: 80 },
    publicServices: [{
      acceptsDropOff: true,
      supportsCollection: false,
      customerInstructions: "Use the front desk.",
      publicNotice: null,
    }],
    serviceZone: {
      id: "zone-1",
      code: "IKEJA",
      name: "Ikeja",
      lga: { name: "Ikeja" },
      state: { code: "NG-LA", name: "Lagos", country: { code: "NG", name: "Nigeria" } },
    },
  };
  const service = createHubPointsService({
    prismaClient: { hubPoint: { findMany: async input => { args = input; return [point]; } } },
    clock: () => new Date("2026-11-17T12:00:00.000Z"),
  });

  const result = await service.listDiscoverable({ countryCode: "NG", limit: 20 });

  const publicEligibility = args.where.publicServices.some;
  assert.equal(args.where.status, "ACTIVE");
  assert.equal(publicEligibility.serviceType, "PARCEL_DELIVERY");
  assert.equal(publicEligibility.isDiscoverable, true);
  assert.deepEqual(publicEligibility.OR, [{ acceptsDropOff: true }, { supportsCollection: true }]);
  assert.equal(args.where.AND[0].OR[1].partner.is.status, "ACTIVE");
  assert.equal(args.where.AND[0].OR[1].partner.is.verificationStatus, "VERIFIED");
  assert.equal(args.include.publicServices.where.isDiscoverable, true);
  assert.equal(result.data[0].publicService.acceptsDropOff, true);
  assert.equal(result.data[0].publicService.supportsCollection, false);
  assert.equal("operatorPhone" in result.data[0], false);
  assert.equal("capacityConfig" in result.data[0], false);
});


test("nearby discovery ranks and paginates in PostgreSQL with a distance-bound cursor", async () => {
  const point = {
    id: "hub-near",
    name: "Nearby Parcel Hub",
    address: "1 Marina Road, Lagos",
    latitude: "6.5000000",
    longitude: "3.3000000",
    openingHours: null,
    acceptedParcelTypes: ["DOCUMENTS"],
    publicServices: [{
      acceptsDropOff: true,
      supportsCollection: true,
      customerInstructions: null,
      publicNotice: null,
    }],
    serviceZone: {
      id: "zone-1",
      code: "LAGOS",
      name: "Lagos",
      lga: { name: "Lagos Island" },
      state: { code: "NG-LA", name: "Lagos", country: { code: "NG", name: "Nigeria" } },
    },
  };
  let sql;
  let fetchArgs;
  const prismaClient = {
    $queryRaw: async query => {
      sql = query.sql;
      return [{ id: "hub-near", distanceMeters: 1234.4 }, { id: "hub-next", distanceMeters: 2345.6 }];
    },
    hubPoint: {
      findMany: async args => {
        fetchArgs = args;
        return [point];
      },
    },
  };
  const service = createHubPointsService({ prismaClient, clock: () => new Date("2026-11-17T12:00:00.000Z") });
  const result = await service.listDiscoverable({
    countryCode: "NG",
    latitude: 6.5,
    longitude: 3.3,
    radiusMeters: 5000,
    limit: 1,
  });

  assert.match(sql, /ORDER BY "distanceMeters" ASC, hp\.id ASC/);
  assert.match(sql, /LIMIT/);
  assert.match(sql, /"isDiscoverable"/);
  assert.deepEqual(fetchArgs.where.id.in, ["hub-near"]);
  assert.equal(result.data[0].distanceMeters, 1234);
  const cursor = JSON.parse(Buffer.from(result.nextCursor, "base64url").toString("utf8"));
  assert.deepEqual(cursor, {
    v: 1,
    searchKey: JSON.stringify({ latitude: 6.5, longitude: 3.3, radiusMeters: 5000, countryCode: "NG", stateCode: null, serviceZoneId: null, lgaName: null, q: null }),
    distanceMeters: 1234.4,
    id: "hub-near",
  });
});
