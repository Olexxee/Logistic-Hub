import test from "node:test";
import assert from "node:assert/strict";
import { createPlatformOperationalTariffService } from "./platform-operational-tariff.service.js";

const fixedNow = new Date("2026-11-13T12:00:00.000Z");
const tariff = {
  id: "tariff-1", scope: "LOCAL_ZONE", serviceType: "PARCEL_DELIVERY",
  legType: "LOCAL_PICKUP", operationType: null, serviceZoneId: "zone-1",
  originHubPointId: null, destinationHubPointId: null, hubPointId: null,
  parcelCategory: "GENERAL", minWeightGrams: 1, maxWeightGrams: 1000,
  maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, currency: "NGN",
  customerChargeMinor: 150000n, platformChargeMinor: 0n, version: 1,
  status: "DRAFT", effectiveFrom: fixedNow, effectiveUntil: null,
  publishedAt: null, createdByUserId: "admin-1",
};

function transactionClient(overrides = {}) {
  const auditEvents = [];
  const tx = {
    serviceZone: {
      findUnique: async () => ({ id: "zone-1" }),
      ...overrides.serviceZone,
    },
    lGA: { findFirst: async ({ where }) => ({ id: where.id, stateId: where.stateId }), ...overrides.lGA },
    geographicEndpoint: {
      upsert: async ({ create }) => ({ id: "endpoint-lga-1", ...create }),
      findUnique: async () => ({ id: "endpoint-lga-1", scope: "LGA", stateId: "state-1", lgaId: "lga-1" }),
      ...overrides.geographicEndpoint,
    },
    serviceZoneLga: { findMany: async () => [{ serviceZoneId: "zone-1" }], ...overrides.serviceZoneLga },
    hubPoint: { findMany: async () => [], ...overrides.hubPoint },
    platformOperationalTariff: {
      findFirst: async () => null,
      create: async ({ data }) => ({ ...tariff, ...data }),
      findUnique: async () => tariff,
      update: async ({ data }) => ({ ...tariff, ...data }),
      ...overrides.platformOperationalTariff,
    },
    platformOperationalTariffAvailability: {
      findFirst: async () => null,
      create: async ({ data }) => ({ id: "availability-1", ...data }),
      update: async ({ data }) => ({ id: "availability-1", ...data }),
      ...overrides.platformOperationalTariffAvailability,
    },
    operationalAuditEvent: {
      create: async ({ data }) => { auditEvents.push(data); return data; },
    },
  };
  return { tx, auditEvents };
}

test("creates a draft tariff with BigInt storage and an audit event", async () => {
  const { tx, auditEvents } = transactionClient();
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });
  const created = await service.create({
    scope: "LOCAL_ZONE", serviceType: "PARCEL_DELIVERY", legType: "LOCAL_PICKUP",
    serviceZoneId: "zone-1", parcelCategory: "GENERAL", minWeightGrams: 1,
    maxWeightGrams: 1000, currency: "NGN", customerChargeMinor: "150000",
    platformChargeMinor: "0", effectiveFrom: fixedNow, reason: "Approved tariff",
  }, "admin-1");

  assert.equal(created.customerChargeMinor, "150000");
  assert.equal(created.platformChargeMinor, "0");
  assert.equal(created.status, "DRAFT");
  assert.equal(created.createdByUserId, "admin-1");
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].action, "PLATFORM_OPERATIONAL_TARIFF_CREATED");
  assert.equal("driverPayoutMinor" in created, false);
  assert.equal("partnerExecutionCostMinor" in created, false);
});

test("publishing fails closed when exact-scope availability is absent", async () => {
  const { tx } = transactionClient({
    serviceZone: {
      findUnique: async () => ({
        id: "zone-1", isActive: true,
        state: { isActive: true, country: { isActive: true } },
        availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
      }),
    },
  });
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });

  await assert.rejects(
    service.publish("tariff-1", "admin-1", "Publish approved tariff"),
    error => error.code === "PLATFORM_OPERATIONAL_TARIFF_NOT_ENABLED",
  );
});

test("publishing rejects a non-draft tariff before changing state", async () => {
  const { tx } = transactionClient({
    platformOperationalTariff: {
      findUnique: async () => ({ ...tariff, status: "ACTIVE" }),
    },
  });
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });

  await assert.rejects(
    service.publish("tariff-1", "admin-1", "Publish approved tariff"),
    error => error.code === "PLATFORM_OPERATIONAL_TARIFF_NOT_DRAFT",
  );
});

test("retirement is restricted to active tariffs and is audited", async () => {
  const active = { ...tariff, status: "ACTIVE" };
  const { tx, auditEvents } = transactionClient({
    platformOperationalTariff: {
      findUnique: async () => active,
      update: async ({ data }) => ({ ...active, ...data }),
    },
  });
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });
  const retired = await service.retire("tariff-1", "admin-1", "Retire superseded tariff");
  assert.equal(retired.status, "RETIRED");
  assert.equal(auditEvents[0].action, "PLATFORM_OPERATIONAL_TARIFF_RETIRED");
});


test("creates a LOCAL_LGA tariff against an immutable canonical LGA endpoint", async () => {
  const { tx, auditEvents } = transactionClient();
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });
  const created = await service.create({
    scope: "LOCAL_LGA", serviceType: "PARCEL_DELIVERY", legType: "LOCAL_PICKUP",
    stateId: "state-1", lgaId: "lga-1",
    parcelCategory: "other", minWeightGrams: 1, maxWeightGrams: 1000,
    currency: "NGN", customerChargeMinor: "150000", platformChargeMinor: "0",
    effectiveFrom: fixedNow, reason: "Approved LGA local tariff",
  }, "admin-1");
  assert.equal(created.scope, "LOCAL_LGA");
  assert.equal(created.serviceZoneId, null);
  assert.equal(created.geographicEndpointId, "endpoint-lga-1");
  assert.equal(auditEvents[0].action, "PLATFORM_OPERATIONAL_TARIFF_CREATED");
});

test("enabling LOCAL_LGA availability requires effective LGA parcel service membership", async () => {
  const { tx, auditEvents } = transactionClient();
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });
  const result = await service.setAvailability({
    scope: "LOCAL_LGA", serviceType: "PARCEL_DELIVERY", legType: "FINAL_MILE",
    stateId: "state-1", lgaId: "lga-1", isEnabled: true,
    startsAt: null, endsAt: null, reason: "Enable LGA local availability",
  }, "admin-1");
  assert.equal(result.scope, "LOCAL_LGA");
  assert.equal(result.geographicEndpointId, "endpoint-lga-1");
  assert.equal(auditEvents[0].action, "PLATFORM_OPERATIONAL_TARIFF_AVAILABILITY_UPDATED");
});

test("LOCAL_LGA availability cannot be enabled without an effective LGA service membership", async () => {
  const { tx } = transactionClient({ serviceZoneLga: { findMany: async () => [] } });
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });
  await assert.rejects(
    service.setAvailability({
      scope: "LOCAL_LGA", serviceType: "PARCEL_DELIVERY", legType: "LOCAL_PICKUP",
      stateId: "state-1", lgaId: "lga-1", isEnabled: true,
      reason: "Enable unavailable LGA",
    }, "admin-1"),
    error => error.code === "OPERATIONAL_TARIFF_LOCATION_UNAVAILABLE",
  );
});

test("creates HUB_TRANSFER tariffs only for hubs in the same State", async () => {
  const hubRows = ["hub-a", "hub-b"].map(id => ({
    id, status: "ACTIVE",
    serviceZone: {
      stateId: "state-1", isActive: true,
      state: { isActive: true, country: { isActive: true } },
      availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
    },
  }));
  const { tx, auditEvents } = transactionClient({
    hubPoint: { findMany: async () => hubRows },
  });
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });
  const created = await service.create({
    scope: "HUB_PAIR", serviceType: "PARCEL_DELIVERY", legType: "HUB_TRANSFER",
    originHubPointId: "hub-a", destinationHubPointId: "hub-b",
    parcelCategory: "other", minWeightGrams: 1, maxWeightGrams: 1000,
    currency: "NGN", customerChargeMinor: "150000", platformChargeMinor: "0",
    effectiveFrom: fixedNow, reason: "Approved same-State hub transfer tariff",
  }, "admin-1");
  assert.equal(created.legType, "HUB_TRANSFER");
  assert.equal(created.scope, "HUB_PAIR");
  assert.equal(auditEvents[0].action, "PLATFORM_OPERATIONAL_TARIFF_CREATED");
});

test("rejects HUB_TRANSFER tariffs between hubs in different States", async () => {
  const hubRows = [
    { id: "hub-a", serviceZone: { stateId: "state-a" } },
    { id: "hub-b", serviceZone: { stateId: "state-b" } },
  ];
  const { tx } = transactionClient({
    hubPoint: { findMany: async () => hubRows },
  });
  const service = createPlatformOperationalTariffService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => fixedNow,
  });
  await assert.rejects(
    service.create({
      scope: "HUB_PAIR", serviceType: "PARCEL_DELIVERY", legType: "HUB_TRANSFER",
      originHubPointId: "hub-a", destinationHubPointId: "hub-b",
      parcelCategory: "other", minWeightGrams: 1, maxWeightGrams: 1000,
      currency: "NGN", customerChargeMinor: "150000", platformChargeMinor: "0",
      effectiveFrom: fixedNow, reason: "Reject cross-State local transfer",
    }, "admin-1"),
    error => error.code === "HUB_TRANSFER_STATE_MISMATCH",
  );
});
