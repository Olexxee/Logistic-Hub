import test from "node:test";
import assert from "node:assert/strict";
import { createPlatformRoutePricingService } from "./platform-route-pricing.service.js";

const now = new Date("2026-11-20T12:00:00.000Z");
const validBoundary = {
  type: "Polygon",
  coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]],
};

const draftRate = overrides => ({
  id: "rate-1",
  originServiceZoneId: "origin-zone",
  destinationServiceZoneId: "destination-zone",
  serviceType: "PARCEL_DELIVERY",
  parcelCategory: "documents",
  minWeightGrams: 1,
  maxWeightGrams: 1000,
  currency: "NGN",
  customerTransportChargeMinor: 150000n,
  platformChargeMinor: 5000n,
  driverPayoutMinor: 100000n,
  effectiveFrom: new Date("2026-11-20T00:00:00.000Z"),
  effectiveUntil: null,
  status: "DRAFT",
  version: 1,
  ...overrides,
});

const eligibleZones = overrides => [
  {
    id: "origin-zone",
    isActive: true,
    boundaryGeoJson: validBoundary,
    state: { isActive: true, country: { isActive: true } },
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
    ...overrides,
  },
  {
    id: "destination-zone",
    isActive: true,
    boundaryGeoJson: {
      type: "Polygon",
      coordinates: [[[8, 6], [9, 6], [9, 7], [8, 7], [8, 6]]],
    },
    state: { isActive: true, country: { isActive: true } },
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
    ...overrides,
  },
];

function createHarness({
  rate = draftRate(),
  route = { isEnabled: true, startsAt: null, endsAt: null },
  zones = eligibleZones(),
  overlap = null,
} = {}) {
  const calls = { rateUpdate: [], audit: [], overlapQuery: null };
  const tx = {
    platformRouteRate: {
      findUnique: async () => rate,
      findFirst: async args => {
        calls.overlapQuery = args;
        return overlap;
      },
      update: async args => {
        calls.rateUpdate.push(args);
        return { ...rate, ...args.data };
      },
    },
    platformRouteAvailability: {
      findUnique: async () => route,
    },
    serviceZone: {
      findMany: async ({ where } = {}) => zones.filter(zone =>
        (!where?.id?.in || where.id.in.includes(zone.id))
        && (where?.isActive !== true || zone.isActive === true)
        && (where?.state?.isActive !== true || zone.state?.isActive === true)
        && (where?.state?.country?.isActive !== true || zone.state?.country?.isActive === true)
        && (!where?.availability?.some || (zone.availability ?? []).some(item =>
          item.serviceType === where.availability.some.serviceType
          && item.isEnabled === true
          && (!item.startsAt || item.startsAt <= now)
          && (!item.endsAt || item.endsAt > now)
        ))
      ),
    },
    operationalAuditEvent: {
      create: async args => {
        calls.audit.push(args);
        return args.data;
      },
    },
  };
  const prismaClient = {
    $transaction: async work => work(tx),
  };
  return {
    service: createPlatformRoutePricingService({ prismaClient, clock: () => now }),
    calls,
  };
}

test("publishes a valid draft only after route and endpoint eligibility checks", async () => {
  const { service, calls } = createHarness();

  const result = await service.publish("rate-1", "admin-1", "Commercial rates approved");

  assert.equal(result.status, "ACTIVE");
  assert.equal(result.publishedAt.toISOString(), now.toISOString());
  assert.equal(calls.rateUpdate.length, 1);
  assert.deepEqual(calls.rateUpdate[0], {
    where: { id: "rate-1" },
    data: { status: "ACTIVE", publishedAt: now },
  });
  assert.equal(calls.audit.length, 1);
  assert.equal(calls.audit[0].data.action, "PLATFORM_ROUTE_RATE_PUBLISHED");
  assert.equal(calls.audit[0].data.actorUserId, "admin-1");
  assert.equal(calls.audit[0].data.reason, "Commercial rates approved");
  assert.equal(calls.overlapQuery.where.status, "ACTIVE");
});

test("does not publish when the directed route is disabled or outside its effective window", async () => {
  for (const route of [
    { isEnabled: false, startsAt: null, endsAt: null },
    { isEnabled: true, startsAt: new Date("2026-11-20T12:01:00.000Z"), endsAt: null },
    { isEnabled: true, startsAt: null, endsAt: now },
  ]) {
    const { service, calls } = createHarness({ route });
    await assert.rejects(
      service.publish("rate-1", "admin-1", "Commercial rates approved"),
      error => error.code === "PLATFORM_ROUTE_NOT_ENABLED",
    );
    assert.equal(calls.rateUpdate.length, 0);
    assert.equal(calls.audit.length, 0);
  }
});

test("does not publish when either endpoint is inactive, unserviceable or has an invalid boundary", async () => {
  const cases = [
    eligibleZones({ isActive: false }),
    eligibleZones({ state: { isActive: false, country: { isActive: true } } }),
    eligibleZones({ boundaryGeoJson: null }),
    eligibleZones({ availability: [] }),
  ];

  for (const zones of cases) {
    const { service, calls } = createHarness({ zones });
    await assert.rejects(
      service.publish("rate-1", "admin-1", "Commercial rates approved"),
      error => error.code === "ENDPOINT_ZONE_UNAVAILABLE",
    );
    assert.equal(calls.rateUpdate.length, 0);
  }
});

test("does not publish a draft with a non-canonical weight band", async () => {
  const { service, calls } = createHarness({
    rate: draftRate({ minWeightGrams: 1000, maxWeightGrams: 2000 }),
  });

  await assert.rejects(
    service.publish("rate-1", "admin-1", "Commercial rates approved"),
    error => error.code === "PLATFORM_ROUTE_RATE_WEIGHT_BAND_INVALID",
  );
  assert.equal(calls.rateUpdate.length, 0);
});

test("does not publish a draft that overlaps an active tariff for the same directed route", async () => {
  const { service, calls } = createHarness({
    overlap: { id: "existing-active-rate" },
  });

  await assert.rejects(
    service.publish("rate-1", "admin-1", "Commercial rates approved"),
    error => error.code === "PLATFORM_ROUTE_RATE_OVERLAP",
  );
  assert.equal(calls.rateUpdate.length, 0);
  assert.equal(calls.audit.length, 0);
  assert.equal(calls.overlapQuery.where.originServiceZoneId, "origin-zone");
  assert.equal(calls.overlapQuery.where.destinationServiceZoneId, "destination-zone");
  assert.equal(calls.overlapQuery.where.parcelCategory, "documents");
});

test("retires an active tariff with an actor-attributed audit event", async () => {
  const { service, calls } = createHarness({
    rate: draftRate({ status: "ACTIVE", publishedAt: now }),
  });

  const result = await service.retire("rate-1", "admin-1", "Commercial rates withdrawn");

  assert.equal(result.status, "RETIRED");
  assert.equal(calls.rateUpdate.length, 1);
  assert.deepEqual(calls.rateUpdate[0], {
    where: { id: "rate-1" },
    data: { status: "RETIRED" },
  });
  assert.equal(calls.audit.length, 1);
  assert.equal(calls.audit[0].data.action, "PLATFORM_ROUTE_RATE_RETIRED");
  assert.equal(calls.audit[0].data.actorUserId, "admin-1");
  assert.equal(calls.audit[0].data.reason, "Commercial rates withdrawn");
});


test("publishes a canonical corridor tariff using canonical availability and corridor policy only", async () => {
  const rate = draftRate({
    originServiceZoneId: null,
    destinationServiceZoneId: null,
    geographicCorridorId: "corridor-1",
  });
  const calls = { availabilityWhere: null, overlapWhere: null, updated: 0, audit: 0, zoneReads: 0 };
  const service = createPlatformRoutePricingService({
    prismaClient: {
      $transaction: async callback => callback({
        platformRouteRate: {
          findUnique: async () => rate,
          findFirst: async args => { calls.overlapWhere = args.where; return null; },
          update: async ({ data }) => { calls.updated += 1; return { ...rate, ...data }; },
        },
        platformRouteAvailability: {
          findUnique: async args => {
            calls.availabilityWhere = args.where;
            return { isEnabled: true, startsAt: null, endsAt: null };
          },
        },
        geographicCorridor: {
          findUnique: async ({ where }) => where.id === "corridor-1"
            ? { id: "corridor-1", serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }
            : null,
        },
        serviceZone: {
          findMany: async () => { calls.zoneReads += 1; return []; },
        },
        operationalAuditEvent: {
          create: async () => { calls.audit += 1; },
        },
      }),
    },
    clock: () => now,
  });

  const result = await service.publish("rate-1", "admin-1", "Canonical commercial tariff approved");

  assert.equal(result.status, "ACTIVE");
  assert.equal(calls.availabilityWhere.geographicCorridorId_serviceType.geographicCorridorId, "corridor-1");
  assert.equal(calls.overlapWhere.geographicCorridorId, "corridor-1");
  assert.equal(calls.overlapWhere.originServiceZoneId, undefined);
  assert.equal(calls.zoneReads, 0);
  assert.equal(calls.updated, 1);
  assert.equal(calls.audit, 1);
});
