import test from "node:test";
import assert from "node:assert/strict";
import { createGeographicIntelligenceService } from "../src/modules/geography/geographic-intelligence.service.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

function snapshot() {
  const dataset = {
    id: "dataset-batch",
    sourceVersion: "grid3-batch",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "b".repeat(64),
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
      stateId: "state-canonical", reviewStatus: "APPROVED", canonicalSnapshotKey: key,
    }],
    lgaMappings: [{
      id: "lga-map", datasetId: dataset.id, featureId: "lga-feature",
      stateId: "state-canonical", lgaId: "lga-canonical",
      reviewStatus: "APPROVED", canonicalSnapshotKey: key,
    }],
  };
}

test("batch resolution prepares one verified snapshot for multiple named endpoints", async () => {
  let reads = 0;
  let ids = 0;
  const data = snapshot();
  const service = createGeographicIntelligenceService({
    repository: {
      findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => {
        reads += 1;
        return data;
      },
    },
    idFactory: () => `resolution-${++ids}`,
    clock: () => new Date("2026-11-26T12:00:00.000Z"),
  });

  const result = await service.resolveCoordinatesBatch({
    inputSource: "MANUAL_COORDINATES",
    locations: [
      { key: "pickup", coordinates: { latitude: 5, longitude: 4 } },
      { key: "destination", coordinates: { latitude: 5.1, longitude: 4.1 } },
    ],
  });

  assert.equal(result.status, "RESOLVED");
  assert.equal(reads, 1);
  assert.equal(result.points.pickup.administrative.lgaId, "lga-canonical");
  assert.equal(result.points.destination.administrative.stateId, "state-canonical");
  assert.equal(result.points.pickup.resolutionId, "resolution-1");
  assert.equal(result.points.destination.resolutionId, "resolution-2");
});

test("batch resolution rejects duplicate endpoint keys and invalid coordinates before reading geography", async () => {
  let reads = 0;
  const service = createGeographicIntelligenceService({
    repository: { findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => { reads += 1; return snapshot(); } },
  });
  const duplicate = await service.resolveCoordinatesBatch({
    inputSource: "DEVICE_GPS",
    locations: [
      { key: "pickup", coordinates: { latitude: 5, longitude: 4 } },
      { key: "pickup", coordinates: { latitude: 5.1, longitude: 4.1 } },
    ],
  });
  assert.equal(duplicate.code, "INVALID_INPUT");
  const invalid = await service.resolveCoordinatesBatch({
    inputSource: "DEVICE_GPS",
    locations: [{ key: "pickup", coordinates: { latitude: 91, longitude: 4 } }],
  });
  assert.equal(invalid.code, "INVALID_INPUT");
  const unsafeKey = await service.resolveCoordinatesBatch({
    inputSource: "DEVICE_GPS",
    locations: [{ key: "__proto__", coordinates: { latitude: 5, longitude: 4 } }],
  });
  assert.equal(unsafeKey.code, "INVALID_INPUT");
  assert.equal(reads, 0);
});
