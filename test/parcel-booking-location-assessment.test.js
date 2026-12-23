import test from "node:test";
import assert from "node:assert/strict";
import { assessParcelBookingLocations } from "../src/modules/parcels/parcel-booking-location-assessment.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";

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
    lgaAssociations: [{
      stateId: "state-1", lgaId: "lga-1",
      serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
    }],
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


test("booking location assessment resolves canonical geography before loading selected-LGA service zones", async () => {
  const events = [];
  const db = {
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => {
      events.push("administrative-snapshot");
      return snapshot();
    },
    findServiceableParcelZones: async () => {
      events.push("service-zones");
      return [{
        id: "selected-zone",
        state: { id: "state-1" },
        coverageScope: "SELECTED_LGAS",
        lga: null,
        lgaAssociations: [{
          stateId: "state-1", lgaId: "lga-1",
          serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
        }],
        boundaryGeoJson: polygon(3.5, 4.5, 4.5, 5.5),
      }];
    },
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
  assert.deepEqual(events, ["administrative-snapshot", "service-zones"]);
  assert.equal(result.pickupZone.id, "selected-zone");
  assert.equal(result.destinationZone.id, "selected-zone");
});


test("customer-confirmed canonical State/LGA resolves booking without reading boundary snapshots", async () => {
  let snapshotReads = 0;
  const zone = {
    id: "zone-canonical",
    state: { id: "state-1" },
    coverageScope: "SELECTED_LGAS",
    lgaAssociations: [{
      stateId: "state-1",
      lgaId: "lga-1",
      serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
    }],
  };
  const db = {
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => {
      snapshotReads += 1;
      throw new Error("Canonical customer selection must not depend on boundary snapshots.");
    },
    findServiceableParcelZones: async () => [zone],
    findActiveLgaInState: async ({ stateId, lgaId }) =>
      stateId === "state-1" && lgaId === "lga-1" ? { id: lgaId, stateId } : null,
  };
  const result = await assessParcelBookingLocations({
    db,
    now: new Date("2026-11-25T08:00:00.000Z"),
    input: {
      pickup: { longitude: 150, latitude: -40 },
      destination: { longitude: -150, latitude: 40 },
      pickupStateId: "state-1",
      pickupLgaId: "lga-1",
      destinationStateId: "state-1",
      destinationLgaId: "lga-1",
    },
  });

  assert.equal(snapshotReads, 0);
  assert.equal(result.snapshot, null);
  assert.equal(result.pickupZone.id, "zone-canonical");
  assert.equal(result.pickupAdministrativeLocation.resolutionMethod, "CUSTOMER_CONFIRMED");
  assert.equal(result.pickupAdministrativeLocation.confidence, "AUTHORITATIVE");
  assert.equal(result.pickupAdministrativeLocation.stateId, "state-1");
});

test("customer-confirmed location rejects an LGA that does not belong to its selected State", async () => {
  const db = {
    findServiceableParcelZones: async () => [],
    findActiveLgaInState: async ({ stateId, lgaId }) =>
      stateId === "state-1" && lgaId === "lga-1" ? { id: lgaId, stateId } : null,
  };
  await assert.rejects(
    assessParcelBookingLocations({
      db,
      now: new Date("2026-11-25T08:00:00.000Z"),
      input: {
        pickup: { longitude: 4, latitude: 5 },
        destination: { longitude: 4.1, latitude: 5.1 },
        pickupStateId: "state-1",
        pickupLgaId: "lga-1",
        destinationStateId: "state-2",
        destinationLgaId: "lga-1",
      },
    }),
    error => error.code === "VALIDATION_ERROR" || error.statusCode === 400,
  );
});

test("partial canonical selections are rejected rather than silently spatially inferred", async () => {
  const db = {
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => {
      throw new Error("A partial identity must not silently fall back to polygon inference.");
    },
  };
  await assert.rejects(
    assessParcelBookingLocations({
      db,
      now: new Date("2026-11-25T08:00:00.000Z"),
      input: {
        pickup: { longitude: 4, latitude: 5 },
        destination: { longitude: 4.1, latitude: 5.1 },
        pickupStateId: "state-1",
        pickupLgaId: "lga-1",
      },
    }),
    error => error.statusCode === 400,
  );
});
