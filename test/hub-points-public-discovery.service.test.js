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
