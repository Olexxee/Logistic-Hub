import test from "node:test";
import assert from "node:assert/strict";
import { availabilityListSchema } from "./platform-route-pricing.validators.js";
import { createPlatformRoutePricingService } from "./platform-route-pricing.service.js";

const validBoundary = {
  type: "Polygon",
  coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]],
};

test("availability list filters accept only supported directed-route filters", () => {
  assert.equal(availabilityListSchema.safeParse({}).success, true);
  assert.equal(availabilityListSchema.safeParse({
    originServiceZoneId: "origin-zone",
    destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY",
  }).success, true);
  assert.equal(availabilityListSchema.safeParse({ serviceType: "PASSENGER_RIDE" }).success, false);
  assert.equal(availabilityListSchema.safeParse({ unexpected: "value" }).success, false);
});

test("lists configured route availability with endpoint zone summaries", async () => {
  let receivedArgs;
  const record = {
    id: "availability-1",
    originServiceZoneId: "origin-zone",
    destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    startsAt: null,
    endsAt: null,
    originServiceZone: { id: "origin-zone", code: "LAG-IKE", name: "Ikeja" },
    destinationServiceZone: { id: "destination-zone", code: "LAG-LEK", name: "Lekki" },
  };
  const service = createPlatformRoutePricingService({
    prismaClient: {
      platformRouteAvailability: {
        findMany: async args => {
          receivedArgs = args;
          return [record];
        },
      },
    },
  });

  const items = await service.listAvailability({
    originServiceZoneId: "origin-zone",
    serviceType: "PARCEL_DELIVERY",
  });

  assert.deepEqual(receivedArgs.where, {
    originServiceZoneId: "origin-zone",
    serviceType: "PARCEL_DELIVERY",
  });
  assert.deepEqual(items[0].origin, record.originServiceZone);
  assert.deepEqual(items[0].destination, record.destinationServiceZone);
  assert.equal(items[0].isEnabled, true);
});


test("enabling a directed route rejects inactive or boundary-less endpoint zones", async () => {
  let availabilityWriteCalled = false;
  const inactiveZone = {
    id: "origin-zone",
    isActive: false,
    boundaryGeoJson: null,
    state: { isActive: true, country: { isActive: true } },
    availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
  };
  const activeZone = {
    ...inactiveZone,
    id: "destination-zone",
    isActive: true,
    boundaryGeoJson: {
      type: "Polygon",
      coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]],
    },
  };
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        serviceZone: { findMany: async () => [inactiveZone, activeZone] },
        platformRouteAvailability: {
          findUnique: async () => null,
          upsert: async () => { availabilityWriteCalled = true; },
        },
      }),
    },
  });
  await assert.rejects(service.setAvailability({
    originServiceZoneId: "origin-zone",
    destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    reason: "Enable this directed corridor",
  }, "admin-1"), { code: "ENDPOINT_ZONE_UNAVAILABLE" });
  assert.equal(availabilityWriteCalled, false);
});



test("enabling a directed route rejects active endpoints with invalid boundaries", async () => {
  let availabilityWriteCalled = false;
  const zone = {
    isActive: true,
    state: { isActive: true, country: { isActive: true } },
    availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
  };
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        serviceZone: {
          findMany: async () => [
            { ...zone, id: "origin-zone", boundaryGeoJson: null },
            { ...zone, id: "destination-zone", boundaryGeoJson: validBoundary },
          ],
        },
        platformRouteAvailability: {
          findUnique: async () => null,
          upsert: async () => { availabilityWriteCalled = true; },
        },
      }),
    },
  });
  await assert.rejects(service.setAvailability({
    originServiceZoneId: "origin-zone",
    destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    reason: "Enable this directed corridor",
  }, "admin-1"), { code: "ENDPOINT_ZONE_UNAVAILABLE" });
  assert.equal(availabilityWriteCalled, false);
});

test("draft tariff creation accepts valid inactive endpoint zones", async () => {
  const zoneRows = [
    { id: "origin-zone", isActive: false, boundaryGeoJson: validBoundary },
    { id: "destination-zone", isActive: false, boundaryGeoJson: validBoundary },
  ];
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        serviceZone: { findMany: async () => zoneRows },
        platformRouteRate: {
          findFirst: async () => null,
          create: async ({ data }) => ({ id: "draft-rate", status: "DRAFT", ...data }),
        },
        operationalAuditEvent: { create: async ({ data }) => ({ id: "audit-1", ...data }) },
      }),
    },
  });
  const result = await service.create({
    originServiceZoneId: "origin-zone",
    destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY",
    parcelCategory: "STANDARD",
    minWeightGrams: 1,
    maxWeightGrams: 1000,
    currency: "NGN",
    customerTransportChargeMinor: "150000",
    platformChargeMinor: "5000",
    driverPayoutMinor: "100000",
    effectiveFrom: new Date("2026-11-20T00:00:00.000Z"),
    reason: "Prepare the corridor tariff",
  }, "admin-1");
  assert.equal(result.id, "draft-rate");
  assert.equal(result.status, "DRAFT");
});

test("draft tariff creation rejects endpoint zones without valid saved boundaries", async () => {
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        serviceZone: {
          findMany: async () => [
            { id: "origin-zone", boundaryGeoJson: null },
            { id: "destination-zone", boundaryGeoJson: validBoundary },
          ],
        },
      }),
    },
  });
  await assert.rejects(service.create({
    originServiceZoneId: "origin-zone",
    destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY",
    parcelCategory: "STANDARD",
    minWeightGrams: 1,
    maxWeightGrams: 1000,
    currency: "NGN",
    customerTransportChargeMinor: "150000",
    platformChargeMinor: "5000",
    driverPayoutMinor: "100000",
    effectiveFrom: new Date("2026-11-20T00:00:00.000Z"),
    reason: "Prepare the corridor tariff",
  }, "admin-1"), { code: "SERVICE_ZONE_BOUNDARY_INVALID" });
});


test("enabling a directed route rejects endpoints that overlap another active zone for the same service", async () => {
  let availabilityWriteCalled = false;
  const endpointZones = [
    { id: "origin-zone", code: "ORIGIN", isActive: true, boundaryGeoJson: validBoundary,
      state: { isActive: true, country: { isActive: true } },
      availability: [{ isEnabled: true, startsAt: null, endsAt: null }] },
    { id: "destination-zone", code: "DEST", isActive: true,
      boundaryGeoJson: { type: "Polygon", coordinates: [[[8, 6], [9, 6], [9, 7], [8, 7], [8, 6]]] },
      state: { isActive: true, country: { isActive: true } },
      availability: [{ isEnabled: true, startsAt: null, endsAt: null }] },
  ];
  const conflictingZone = {
    id: "overlapping-zone", code: "OVERLAP", isActive: true,
    boundaryGeoJson: { type: "Polygon", coordinates: [[[3.5, 6.5], [4.5, 6.5], [4.5, 7.5], [3.5, 7.5], [3.5, 6.5]]] },
  };
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        serviceZone: {
          findMany: async ({ where }) => where.id?.in ? endpointZones : [conflictingZone],
        },
        platformRouteAvailability: {
          findUnique: async () => null,
          upsert: async () => { availabilityWriteCalled = true; },
        },
      }),
    },
  });
  await assert.rejects(service.setAvailability({
    originServiceZoneId: "origin-zone",
    destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    reason: "Enable this directed corridor",
  }, "admin-1"), { code: "ACTIVE_ZONE_BOUNDARY_OVERLAP" });
  assert.equal(availabilityWriteCalled, false);
});


test("enabling a parcel corridor permits a contained same-State LGA override of its state-wide fallback", async () => {
  let availabilityWriteCalled = false;
  const statewide = {
    id: "statewide-zone", code: "STATEWIDE", stateId: "state-a", lgaId: null,
    isActive: true,
    boundaryGeoJson: { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
    state: { id: "state-a", isActive: true, country: { isActive: true } },
    availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
  };
  const lga = {
    id: "lga-zone", code: "LGA", stateId: "state-a", lgaId: "lga-a",
    isActive: true,
    boundaryGeoJson: { type: "Polygon", coordinates: [[[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]]] },
    state: { id: "state-a", isActive: true, country: { isActive: true } },
    availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
  };
  const destination = {
    id: "destination-zone", code: "DEST", stateId: "state-b", lgaId: null,
    isActive: true,
    boundaryGeoJson: { type: "Polygon", coordinates: [[[20, 20], [21, 20], [21, 21], [20, 21], [20, 20]]] },
    state: { id: "state-b", isActive: true, country: { isActive: true } },
    availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
  };
  const endpoints = [lga, destination];
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        serviceZone: { findMany: async ({ where }) => where.id?.in ? endpoints : [statewide] },
        platformRouteAvailability: {
          findUnique: async () => null,
          upsert: async () => { availabilityWriteCalled = true; return { id: "availability-1" }; },
        },
        operationalAuditEvent: { create: async ({ data }) => data },
      }),
    },
  });
  await service.setAvailability({
    originServiceZoneId: "lga-zone", destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY", isEnabled: true, reason: "Enable verified corridor",
  }, "admin-1");
  assert.equal(availabilityWriteCalled, true);
});

test("enabling a parcel corridor still rejects overlapping same-level zones", async () => {
  let availabilityWriteCalled = false;
  const first = {
    id: "lga-a", code: "LGA-A", stateId: "state-a", lgaId: "lga-a", isActive: true,
    boundaryGeoJson: validBoundary,
    state: { id: "state-a", isActive: true, country: { isActive: true } },
    availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
  };
  const destination = {
    id: "destination-zone", code: "DEST", stateId: "state-b", lgaId: null, isActive: true,
    boundaryGeoJson: { type: "Polygon", coordinates: [[[8, 6], [9, 6], [9, 7], [8, 7], [8, 6]]] },
    state: { id: "state-b", isActive: true, country: { isActive: true } },
    availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
  };
  const overlapping = {
    id: "lga-b", code: "LGA-B", stateId: "state-a", lgaId: "lga-b", isActive: true,
    boundaryGeoJson: { type: "Polygon", coordinates: [[[3.5, 6.5], [4.5, 6.5], [4.5, 7.5], [3.5, 7.5], [3.5, 6.5]]] },
    state: { id: "state-a", isActive: true, country: { isActive: true } },
  };
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        serviceZone: { findMany: async ({ where }) => where.id?.in ? [first, destination] : [overlapping] },
        platformRouteAvailability: { findUnique: async () => null, upsert: async () => { availabilityWriteCalled = true; } },
      }),
    },
  });
  await assert.rejects(service.setAvailability({
    originServiceZoneId: "lga-a", destinationServiceZoneId: "destination-zone",
    serviceType: "PARCEL_DELIVERY", isEnabled: true, reason: "Test conflict",
  }, "admin-1"), { code: "ACTIVE_ZONE_BOUNDARY_OVERLAP" });
  assert.equal(availabilityWriteCalled, false);
});


test("canonical availability is configured against one corridor without touching legacy zones", async () => {
  const calls = { corridor: 0, availabilityWhere: null, upsert: null, audit: 0 };
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        geographicCorridor: {
          findUnique: async ({ where }) => {
            calls.corridor += 1;
            assert.equal(where.id, "corridor-1");
            return { id: "corridor-1", serviceType: "PARCEL_DELIVERY" };
          },
        },
        platformRouteAvailability: {
          findUnique: async args => { calls.availabilityWhere = args.where; return null; },
          upsert: async args => { calls.upsert = args; return { id: "availability-1", ...args.create }; },
        },
        operationalAuditEvent: {
          create: async () => { calls.audit += 1; },
        },
      }),
    },
  });

  const result = await service.setAvailability({
    geographicCorridorId: "corridor-1",
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    reason: "Approve canonical parcel route pricing",
  }, "admin-1");

  assert.equal(result.geographicCorridorId, "corridor-1");
  assert.deepEqual(calls.availabilityWhere, {
    geographicCorridorId_serviceType: {
      geographicCorridorId: "corridor-1",
      serviceType: "PARCEL_DELIVERY",
    },
  });
  assert.equal(calls.upsert.create.originServiceZoneId, null);
  assert.equal(calls.upsert.create.destinationServiceZoneId, null);
  assert.equal(calls.upsert.create.geographicCorridorId, "corridor-1");
  assert.equal(calls.corridor, 1);
  assert.equal(calls.audit, 1);
});
