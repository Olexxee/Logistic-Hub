import test from "node:test";
import assert from "node:assert/strict";
import { assessRideBookingLocations } from "../src/modules/rides/ride-booking-location-assessment.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

function snapshot() {
  const dataset = {
    id: "dataset-ride",
    sourceVersion: "grid3-ride",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "c".repeat(64),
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

function fixture({ pickupHint, destinationHint, rideEnabled = true } = {}) {
  const administrativeSnapshot = snapshot();
  let snapshotReads = 0;
  const zone = {
    id: "ride-zone-a",
    state: { id: "state-1" },
    lga: { id: "lga-1" },
    availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: rideEnabled }],
  };
  const db = {
    findServiceableRideZones: async () => [zone],
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => {
      snapshotReads += 1;
      return administrativeSnapshot;
    },
    findActiveLgaInState: async ({ stateId, lgaId }) =>
      stateId === "state-1" && lgaId === "lga-1"
        ? { id: lgaId, stateId, name: "Test LGA" }
        : null,
  };
  const geographicIntelligence = {
    resolveCoordinatesBatch: async ({ locations }) => ({
      status: "RESOLVED",
      points: Object.fromEntries(locations.map(location => [location.key, {
        administrative: { stateId: "state-1", lgaId: "lga-1" },
        provenance: {
          stateFeatureId: "state-feature",
          lgaFeatureId: "lga-feature",
          datasetId: administrativeSnapshot.dataset.id,
          datasetVersion: administrativeSnapshot.dataset.sourceVersion,
          canonicalSnapshotKey: administrativeSnapshot.stateMappings[0].canonicalSnapshotKey,
          operationalMode: "VERIFIED",
        },
      }])),
    }),
  };
  return {
    db,
    geographicIntelligence,
    getSnapshotReads: () => snapshotReads,
    input: {
      ...(pickupHint ? { pickupServiceZoneId: pickupHint } : {}),
      ...(destinationHint ? { destinationServiceZoneId: destinationHint } : {}),
      pickup: { latitude: 5, longitude: 4 },
      destination: { latitude: 5.1, longitude: 4.1 },
    },
  };
}

const now = new Date("2026-11-26T12:00:00.000Z");
const canonicalInput = {
  pickupStateId: "state-1",
  pickupLgaId: "lga-1",
  destinationStateId: "state-1",
  destinationLgaId: "lga-1",
};

test("ride assessment derives both active passenger-ride zones from legacy coordinates", async () => {
  const data = fixture();
  const result = await assessRideBookingLocations({ ...data, now });
  assert.equal(result.pickupZone.id, "ride-zone-a");
  assert.equal(result.destinationZone.id, "ride-zone-a");
  assert.equal(result.pickupAdministrativeLocation.lgaId, "lga-1");
  assert.equal(result.pickupAdministrativeLocation.resolutionMethod, "VERIFIED_SPATIAL_INFERENCE");
  assert.equal(data.getSnapshotReads(), 1);
});

test("customer-confirmed State/LGA identity resolves without reading boundary snapshots", async () => {
  const data = fixture();
  const result = await assessRideBookingLocations({
    ...data,
    now,
    input: { ...data.input, ...canonicalInput },
  });
  assert.equal(data.getSnapshotReads(), 0);
  assert.equal(result.snapshot, null);
  assert.equal(result.expectedCanonicalSnapshotKey, null);
  assert.equal(result.pickupZone.id, "ride-zone-a");
  assert.equal(result.destinationZone.id, "ride-zone-a");
  assert.equal(result.pickupAdministrativeLocation.resolutionMethod, "CUSTOMER_CONFIRMED");
  assert.equal(result.pickupAdministrativeLocation.confidence, "AUTHORITATIVE");
  assert.equal(result.destinationAdministrativeLocation.stateId, "state-1");
});

test("customer-confirmed ride identity rejects an LGA outside its selected State", async () => {
  const data = fixture();
  await assert.rejects(
    assessRideBookingLocations({
      ...data,
      now,
      input: { ...data.input, ...canonicalInput, destinationStateId: "state-other" },
    }),
    error => error.statusCode === 400,
  );
  assert.equal(data.getSnapshotReads(), 0);
});

test("partial canonical ride identity is rejected instead of silently falling back to polygons", async () => {
  const data = fixture();
  await assert.rejects(
    assessRideBookingLocations({
      ...data,
      now,
      input: { ...data.input, pickupStateId: "state-1", pickupLgaId: "lga-1" },
    }),
    error => error.statusCode === 400,
  );
  assert.equal(data.getSnapshotReads(), 0);
});

test("customer-confirmed ride identity still requires active exact-LGA Passenger Ride availability", async () => {
  const data = fixture({ rideEnabled: false });
  await assert.rejects(
    assessRideBookingLocations({
      ...data,
      now,
      input: { ...data.input, ...canonicalInput },
    }),
    error => error.code === "SERVICE_ZONE_NOT_FOUND",
  );
  assert.equal(data.getSnapshotReads(), 0);
});

test("legacy ride zone IDs are mismatch hints and cannot override server resolution", async () => {
  const data = fixture({ pickupHint: "client-selected-zone" });
  await assert.rejects(
    () => assessRideBookingLocations({ ...data, now }),
    error => error.code === "SERVICE_ZONE_RESOLUTION_MISMATCH",
  );
});
