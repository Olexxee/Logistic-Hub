import test from "node:test";
import assert from "node:assert/strict";
import { createRideDispatchService } from "../src/modules/rides/ride-dispatch.service.js";

function fixture({ pickupEnabled = true, destinationEnabled = true, zoneId = "ride-zone", persistedZoneId = zoneId } = {}) {
  let driverQuery;
  let driverQueryCount = 0;
  let zoneQueryCount = 0;
  const ride = {
    id: "ride-1",
    passengerId: "passenger-1",
    status: "DRAFT",
    pickupStateId: "state-1",
    pickupLgaId: "lga-pickup",
    destinationStateId: "state-1",
    destinationLgaId: "lga-destination",
    pickupServiceZoneId: persistedZoneId,
    destinationServiceZoneId: persistedZoneId,
    vehicleType: "CAR",
    currency: "NGN",
  };
  const zone = {
    id: zoneId,
    state: { id: "state-1" },
    coverageScope: "SELECTED_LGAS",
    lgaAssociations: [
      {
        stateId: "state-1",
        lgaId: "lga-pickup",
        serviceAvailabilities: [{ serviceType: "PASSENGER_RIDE", isEnabled: pickupEnabled }],
      },
      {
        stateId: "state-1",
        lgaId: "lga-destination",
        serviceAvailabilities: [{ serviceType: "PASSENGER_RIDE", isEnabled: destinationEnabled }],
      },
    ],
  };
  const prismaClient = {
    $transaction: callback => callback({
      rideBooking: { findUnique: async () => ride },
      serviceZone: {
        findMany: async () => {
          zoneQueryCount += 1;
          return [zone];
        },
      },
      driverProfile: {
        findMany: async args => {
          driverQueryCount += 1;
          driverQuery = args;
          return [];
        },
      },
    }),
  };
  return {
    service: createRideDispatchService({ prismaClient }),
    getDriverQuery: () => driverQuery,
    getDriverQueryCount: () => driverQueryCount,
    getZoneQueryCount: () => zoneQueryCount,
  };
}

test("passenger ride matching checks exact endpoint service availability before driver eligibility", async () => {
  const data = fixture();
  await assert.rejects(
    data.service.requestMatching({ rideBookingId: "ride-1", user: { id: "passenger-1" } }),
    error => error.code === "NO_ELIGIBLE_DRIVERS",
  );
  const query = data.getDriverQuery();
  assert.equal(data.getZoneQueryCount(), 1);
  assert.equal(query.where.kycTier, "FULL");
  assert.equal(query.where.suspendedAt, null);
  assert.equal("coverage" in query.where, false);
  assert.equal(query.where.AND.length, 1);
  assert.deepEqual(query.where.AND[0].AND.slice(1), [
    { lgaCoverage: { some: { serviceType: "PASSENGER_RIDE", lgaId: "lga-pickup", isEnabled: true } } },
    { lgaCoverage: { some: { serviceType: "PASSENGER_RIDE", lgaId: "lga-destination", isEnabled: true } } },
  ]);
});

test("passenger ride matching stops when either exact endpoint LGA is no longer serviceable", async () => {
  const data = fixture({ destinationEnabled: false });
  await assert.rejects(
    data.service.requestMatching({ rideBookingId: "ride-1", user: { id: "passenger-1" } }),
    error => error.code === "SERVICE_ZONE_NOT_FOUND",
  );
  assert.equal(data.getZoneQueryCount(), 1);
  assert.equal(data.getDriverQueryCount(), 0);
});

test("passenger fare acceptance rechecks exact endpoint serviceability after driver offers exist", async () => {
  let zoneChecks = 0;
  const ride = {
    id: "ride-1",
    passengerId: "passenger-1",
    status: "MATCHING",
    pickupStateId: "state-1",
    pickupLgaId: "lga-pickup",
    destinationStateId: "state-1",
    destinationLgaId: "lga-destination",
    pickupServiceZoneId: "ride-zone",
    destinationServiceZoneId: "ride-zone",
    vehicleType: "CAR",
    currency: "NGN",
  };
  const prismaClient = {
    $transaction: callback => callback({
      rideBooking: { findUnique: async () => ride },
      serviceZone: {
        findMany: async () => {
          zoneChecks += 1;
          return [{
            id: "ride-zone",
            state: { id: "state-1" },
            coverageScope: "SELECTED_LGAS",
            lgaAssociations: [
              {
                stateId: "state-1",
                lgaId: "lga-pickup",
                serviceAvailabilities: [{ serviceType: "PASSENGER_RIDE", isEnabled: true }],
              },
              {
                stateId: "state-1",
                lgaId: "lga-destination",
                serviceAvailabilities: [{ serviceType: "PASSENGER_RIDE", isEnabled: false }],
              },
            ],
          }];
        },
      },
    }),
  };
  const service = createRideDispatchService({ prismaClient });
  await assert.rejects(
    service.acceptFare({
      rideBookingId: "ride-1",
      user: { id: "passenger-1" },
      offerId: "offer-1",
      idempotencyKey: "ride-fare-acceptance-1",
    }),
    error => error.code === "SERVICE_ZONE_NOT_FOUND",
  );
  assert.equal(zoneChecks, 1);
});

test("ride matching maps serializable serviceability conflicts to a retryable conflict", async () => {
  let isolationLevel;
  const prismaClient = {
    $transaction: async (_callback, options) => {
      isolationLevel = options?.isolationLevel;
      const error = new Error("serialization conflict");
      error.code = "P2034";
      throw error;
    },
  };
  const service = createRideDispatchService({ prismaClient });
  await assert.rejects(
    service.requestMatching({ rideBookingId: "ride-1", user: { id: "passenger-1" } }),
    error => error.code === "RIDE_SERVICEABILITY_CONFLICT" && error.statusCode === 409,
  );
  assert.equal(isolationLevel, "Serializable");
});

test("passenger ride matching stops when the canonical LGA now resolves to a different persisted service zone", async () => {
  const data = fixture({ zoneId: "replacement-zone", persistedZoneId: "original-zone" });
  await assert.rejects(
    data.service.requestMatching({ rideBookingId: "ride-1", user: { id: "passenger-1" } }),
    error => error.code === "SERVICE_ZONE_RESOLUTION_MISMATCH",
  );
  assert.equal(data.getZoneQueryCount(), 1);
  assert.equal(data.getDriverQueryCount(), 0);
});
