import test from "node:test";
import assert from "node:assert/strict";
import { createRideBookingsService } from "../src/modules/rides/ride-bookings.service.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

function snapshot() {
  const dataset = {
    id: "dataset-ride-persist",
    sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: "grid3-ride-persist",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "d".repeat(64),
    verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    verifiedAt: new Date("2026-11-21T00:00:00.000Z"),
  };
  const key = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  return {
    dataset,
    features: [
      { id: "state-feature", datasetId: dataset.id, level: "STATE", sourceCode: "01", geometry: polygon(3, 4, 5, 6) },
      { id: "lga-feature", datasetId: dataset.id, level: "LGA", sourceCode: "001", parentSourceCode: "01", geometry: polygon(3.5, 4.5, 4.5, 5.5) },
    ],
    stateMappings: [{
      id: "state-map", datasetId: dataset.id, featureId: "state-feature",
      stateId: "state-1", reviewStatus: "APPROVED", canonicalSnapshotKey: key,
    }],
    lgaMappings: [{
      id: "lga-map", datasetId: dataset.id, featureId: "lga-feature",
      stateId: "state-1", lgaId: "lga-1", reviewStatus: "APPROVED", canonicalSnapshotKey: key,
    }],
  };
}

test("new ride booking persists canonical pickup and destination State/LGA identities", async () => {
  const administrativeSnapshot = snapshot();
  const zone = {
    id: "ride-zone-a",
    boundaryGeoJson: polygon(3.6, 4.6, 4.4, 5.4),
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
  const tx = {
    administrativeBoundaryDataset: { findFirst: async () => administrativeSnapshot.dataset },
    administrativeBoundaryFeature: { findMany: async () => administrativeSnapshot.features },
    administrativeBoundaryStateMapping: { findMany: async () => administrativeSnapshot.stateMappings },
    administrativeBoundaryLgaMapping: { findMany: async () => administrativeSnapshot.lgaMappings },
    state: { findMany: async () => [] },
    serviceZone: { findMany: async () => [zone] },
    pricingRule: { findMany: async () => [rule] },
    rideBooking: {
      create: async ({ data }) => {
        createdData = data;
        return { id: "ride-booking", ...data };
      },
    },
    bookingEvent: { create: async () => ({ id: "booking-event" }) },
  };
  const prismaClient = {
    rideBooking: { findUnique: async () => null },
    $transaction: async callback => callback(tx),
  };
  const geographicIntelligence = {
    resolveCoordinatesBatch: async ({ locations }) => ({
      status: "RESOLVED",
      points: Object.fromEntries(locations.map(location => [location.key, {
        administrative: { stateId: "state-1", lgaId: "lga-1" },
        provenance: { stateFeatureId: "state-feature", lgaFeatureId: "lga-feature" },
      }])),
    }),
  };
  const service = createRideBookingsService({
    prismaClient,
    geographicIntelligence,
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
    },
  });

  assert.equal(createdData.pickupStateId, "state-1");
  assert.equal(createdData.pickupLgaId, "lga-1");
  assert.equal(createdData.destinationStateId, "state-1");
  assert.equal(createdData.destinationLgaId, "lga-1");
  assert.equal(result.ride.pickupLgaId, "lga-1");
  assert.equal(result.ride.destinationLgaId, "lga-1");
});
