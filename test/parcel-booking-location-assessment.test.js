import test from "node:test";
import assert from "node:assert/strict";
import { assessParcelBookingLocations } from "../src/modules/parcels/parcel-booking-location-assessment.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { createProvisionalOsunSnapshot, findInteriorPoint } from "./helpers/provisional-osun-snapshot.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[
    [west, south], [east, south], [east, north],
    [west, north], [west, south],
  ]],
});

function snapshot() {
  const dataset = {
    id: "dataset-1",
    sourceVersion: "grid3-v1",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "a".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    verifiedAt: new Date("2026-11-21T00:00:00.000Z"),
  };
  const features = [
    { id: "state-feature", datasetId: dataset.id, level: "STATE", sourceCode: "01", geometry: polygon(3, 4, 5, 6) },
    { id: "lga-feature", datasetId: dataset.id, level: "LGA", sourceCode: "001", parentSourceCode: "01", geometry: polygon(3.5, 4.5, 4.5, 5.5) },
  ];
  const canonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  return {
    dataset,
    features,
    stateMappings: [{
      id: "state-map", datasetId: dataset.id, featureId: "state-feature",
      stateId: "state-1", reviewStatus: "APPROVED", canonicalSnapshotKey,
    }],
    lgaMappings: [{
      id: "lga-map", datasetId: dataset.id, featureId: "lga-feature",
      stateId: "state-1", lgaId: "lga-1", reviewStatus: "APPROVED", canonicalSnapshotKey,
    }],
  };
}

test("booking location assessment uses the canonical snapshot key used by identity mapping", async () => {
  const administrativeSnapshot = snapshot();
  const zone = {
    id: "zone-1",
    state: { id: "state-1" },
    boundaryGeoJson: polygon(3, 4, 5, 6),
  };
  const db = {
    findServiceableParcelZones: async () => [zone],
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot,
    findActiveLgaInState: async () => null,
  };
  const result = await assessParcelBookingLocations({
    db,
    now: new Date("2026-11-25T08:00:00.000Z"),
    input: {
      pickup: { longitude: 4, latitude: 5 },
      destination: { longitude: 4.1, latitude: 5.1 },
    },
  });

  assert.equal(
    result.expectedCanonicalSnapshotKey,
    administrativeSnapshot.stateMappings[0].canonicalSnapshotKey,
  );
  assert.equal(result.pickupAdministrativeLocation.stateId, "state-1");
  assert.equal(result.pickupAdministrativeLocation.lgaId, "lga-1");
  assert.equal(result.destinationAdministrativeLocation.stateId, "state-1");
  assert.equal(result.destinationAdministrativeLocation.lgaId, "lga-1");
});


test("parcel booking assessment accepts only the scoped provisional Osun endpoints and preserves provenance", async () => {
  const administrativeSnapshot = await createProvisionalOsunSnapshot();
  const ifeFeature = administrativeSnapshot.features.find(row => row.id === "ife-source");
  const osogboFeature = administrativeSnapshot.features.find(row => row.id === "osogbo-source");
  const ifePoint = findInteriorPoint(ifeFeature.geometry, [osogboFeature.geometry]);
  const osogboPoint = findInteriorPoint(osogboFeature.geometry, [ifeFeature.geometry]);
  const zone = (id, state, lga, geometry) => ({
    id, state: { id: state.id, isActive: true, country: { code: "NG", isActive: true } },
    lga: { id: lga.id, code: lga.code, name: lga.name },
    boundaryGeoJson: geometry,
  });
  const zones = [
    zone("ife-zone", administrativeSnapshot.canonicalStates[0], administrativeSnapshot.canonicalStates[0].lgas[0], ifeFeature.geometry),
    zone("osogbo-zone", administrativeSnapshot.canonicalStates[0], administrativeSnapshot.canonicalStates[0].lgas[1], osogboFeature.geometry),
  ];
  const db = {
    findServiceableParcelZones: async () => zones,
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => null,
    findProvisionalNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot,
    findActiveLgaInState: async () => null,
  };
  const result = await assessParcelBookingLocations({
    db,
    now: new Date("2026-11-30T12:00:00.000Z"),
    input: {
      pickup: { longitude: ifePoint[0], latitude: ifePoint[1] },
      destination: { longitude: osogboPoint[0], latitude: osogboPoint[1] },
    },
  });
  assert.equal(result.pickupZone.id, "ife-zone");
  assert.equal(result.destinationZone.id, "osogbo-zone");
  assert.equal(result.pickupAdministrativeLocation.trustLevel, "PROVISIONAL");
  assert.equal(result.destinationAdministrativeLocation.trustLevel, "PROVISIONAL");
  assert.equal(result.pickupAdministrativeLocation.provisionalCrosswalkSha256,
    "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e");
  assert.equal(result.expectedCanonicalSnapshotKey, administrativeSnapshot.expectedCanonicalSnapshotKey);
});
