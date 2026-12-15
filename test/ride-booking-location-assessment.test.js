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

function fixture({ pickupHint, destinationHint } = {}) {
  const boundary = polygon(3.6, 4.6, 4.4, 5.4);
  const zone = id => ({
    id,
    boundaryGeoJson: boundary,
    state: { id: "state-1" },
    lga: { id: "lga-1" },
    availability: [{ serviceType: "PASSENGER_RIDE", isEnabled: true }],
  });
  const administrativeSnapshot = snapshot();
  const db = {
    findServiceableRideZones: async () => [zone("ride-zone-a")],
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot,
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
  return {
    db,
    geographicIntelligence,
    input: {
      ...(pickupHint ? { pickupServiceZoneId: pickupHint } : {}),
      ...(destinationHint ? { destinationServiceZoneId: destinationHint } : {}),
      pickup: { latitude: 5, longitude: 4 },
      destination: { latitude: 5.1, longitude: 4.1 },
    },
  };
}

test("ride assessment derives both active passenger-ride zones from coordinates", async () => {
  const data = fixture();
  const result = await assessRideBookingLocations({
    ...data,
    now: new Date("2026-11-26T12:00:00.000Z"),
  });
  assert.equal(result.pickupZone.id, "ride-zone-a");
  assert.equal(result.destinationZone.id, "ride-zone-a");
  assert.equal(result.pickupAdministrativeLocation.lgaId, "lga-1");
});

test("legacy ride zone IDs are mismatch hints and cannot override coordinate resolution", async () => {
  const data = fixture({ pickupHint: "client-selected-zone" });
  await assert.rejects(
    () => assessRideBookingLocations({ ...data, now: new Date("2026-11-26T12:00:00.000Z") }),
    error => error.code === "SERVICE_ZONE_RESOLUTION_MISMATCH",
  );
});
