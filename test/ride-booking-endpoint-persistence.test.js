import test from "node:test";
import assert from "node:assert/strict";
import { createRideBookingsService } from "../src/modules/rides/ride-bookings.service.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

test("new ride booking persists customer-confirmed canonical endpoint identities without boundary reads", async () => {
  const zone = {
    id: "ride-zone-a",
    state: { id: "state-1" },
    coverageScope: "SELECTED_LGAS",
    lgaAssociations: [{
      stateId: "state-1",
      lgaId: "lga-1",
      serviceAvailabilities: [{ serviceType: "PASSENGER_RIDE", isEnabled: true }],
    }],
  };
  const rule = {
    id: "ride-rule",
    serviceZoneId: zone.id,
    currency: "NGN",
    version: 1,
    fixedConnectionFeeMinor: 500n,
    minimumDriverFareMinor: 1000n,
  };
  let createdData;
  let createdEvent;
  const tx = {
    lGA: {
      findFirst: async ({ where }) => where.id === "lga-1" && where.stateId === "state-1"
        ? { id: "lga-1", stateId: "state-1", name: "Test LGA" }
        : null,
    },
    serviceZone: { findMany: async () => [zone] },
    pricingRule: { findMany: async () => [rule] },
    rideBooking: {
      create: async ({ data }) => {
        createdData = data;
        return { id: "ride-booking", ...data };
      },
    },
    bookingEvent: {
      create: async ({ data }) => {
        createdEvent = data;
        return { id: "booking-event" };
      },
    },
  };
  const prismaClient = {
    rideBooking: { findUnique: async () => null },
    $transaction: async callback => callback(tx),
  };
  const service = createRideBookingsService({
    prismaClient,
    clock: () => new Date("2026-12-15T12:00:00.000Z"),
  });

  const result = await service.createDraft({
    passengerId: "passenger-1",
    idempotencyKey: "ride-endpoint-identity-1",
    input: {
      pickup: { latitude: 5, longitude: 4 },
      destination: { latitude: 5.1, longitude: 4.1 },
      pickupAddress: "Pickup",
      destinationAddress: "Destination",
      vehicleType: "CAR",
      pickupStateId: "state-1",
      pickupLgaId: "lga-1",
      destinationStateId: "state-1",
      destinationLgaId: "lga-1",
    },
  });

  assert.equal(createdData.pickupStateId, "state-1");
  assert.equal(createdData.pickupLgaId, "lga-1");
  assert.equal(createdData.destinationStateId, "state-1");
  assert.equal(createdData.destinationLgaId, "lga-1");
  assert.equal(result.ride.pickupLgaId, "lga-1");
  assert.equal(result.ride.destinationLgaId, "lga-1");
  assert.equal(createdEvent.metadata.locationResolution.method, "CUSTOMER_CONFIRMED");
  assert.equal(createdEvent.metadata.locationResolution.confidence, "AUTHORITATIVE");
  assert.equal(createdEvent.metadata.locationResolution.datasetId, null);
  assert.equal(createdEvent.metadata.locationResolution.pickup.resolutionMethod, "CUSTOMER_CONFIRMED");
});
