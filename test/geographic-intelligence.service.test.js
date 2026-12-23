import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createGeographicIntelligenceService } from "../src/modules/geography/geographic-intelligence.service.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import { NIGERIA_PROVISIONAL_CROSSWALK_SHA256, NIGERIA_PROVISIONAL_SOURCE_VERSION } from "../src/modules/geography/nigeria-administrative-coordinate-resolution.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

function snapshot(overrides = {}) {
  const canonicalStates = [{
    id: "state-canonical", countryId: "country-ng", country: { code: "NG" },
    code: "NG-XX", name: "Example State",
    lgas: [{ id: "lga-canonical", stateId: "state-canonical", code: "NG001001", name: "Example LGA" }],
  }];
  const dataset = {
    id: "dataset-verified",
    sourceVersion: "grid3-test",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "a".repeat(64),
    verificationCanonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates }),
    verifiedAt: new Date("2026-11-21T00:00:00.000Z"),
    ...overrides.dataset,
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
    canonicalStates,
  };
}

function serviceWith(snapshotValue) {
  return createGeographicIntelligenceService({
    repository: { findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => snapshotValue },
    clock: () => new Date("2026-11-26T12:00:00.000Z"),
    idFactory: () => "resolution-test-id",
  });
}

test("resolves coordinates to verified canonical geography with provenance", async () => {
  const service = serviceWith(snapshot());
  const result = await service.resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "MAP_PIN",
  });

  assert.equal(result.status, "RESOLVED");
  assert.deepEqual(result.point.administrative, {
    countryCode: "NG",
    stateId: "state-canonical",
    lgaId: "lga-canonical",
    status: "VERIFIED",
  });
  assert.equal(result.point.coordinates.crs, "EPSG:4326");
  assert.equal(result.point.provenance.inputSource, "MAP_PIN");
  assert.equal(result.point.provenance.datasetId, "dataset-verified");
  assert.equal(result.point.provenance.canonicalSnapshotKey,
    `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`);
  assert.equal(result.point.resolvedAt, "2026-11-26T12:00:00.000Z");
  assert.equal(result.point.resolutionId, "resolution-test-id");
  assert.equal("serviceZoneId" in result.point, false);
});

test("rejects malformed or out-of-range coordinates before repository access", async () => {
  let reads = 0;
  const service = createGeographicIntelligenceService({
    repository: { findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => { reads += 1; return snapshot(); } },
  });
  const result = await service.resolveCoordinates({
    coordinates: { latitude: 91, longitude: 4 },
    inputSource: "DEVICE_GPS",
  });
  assert.equal(result.status, "UNRESOLVED");
  assert.equal(result.code, "INVALID_INPUT");
  assert.equal(reads, 0);
});

test("requires a recognized input source", async () => {
  const result = await serviceWith(snapshot()).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "CLIENT_GUESS",
  });
  assert.equal(result.code, "INVALID_INPUT");
  assert.equal(result.reason, "LOCATION_INPUT_SOURCE_INVALID");
});

test("accepts HUB_LOCATION as an explicit provenance source", async () => {
  const result = await serviceWith(snapshot()).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "HUB_LOCATION",
  });
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.point.provenance.inputSource, "HUB_LOCATION");
});

test("fails closed when the verified boundary snapshot is unavailable", async () => {
  const result = await serviceWith(null).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "DEVICE_GPS",
  });
  assert.equal(result.code, "ADMIN_BOUNDARY_UNAVAILABLE");
});

test("fails closed when canonical State/LGA identity changes after attestation", async () => {
  const data = snapshot();
  data.canonicalStates[0].lgas[0].name = "Renamed LGA";
  const result = await serviceWith(data).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "SAVED_ADDRESS",
  });
  assert.equal(result.code, "ADMIN_BOUNDARY_STALE");
  assert.equal(result.reason, "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE");
});

test("fails closed when approved canonical mappings are incomplete", async () => {
  const data = snapshot();
  data.lgaMappings[0].reviewStatus = "PENDING";
  const result = await serviceWith(data).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "SAVED_ADDRESS",
  });
  assert.equal(result.code, "ADMIN_MAPPING_UNVERIFIED");
});

test("returns an explicit ambiguity outcome instead of selecting an overlapping LGA", async () => {
  const data = snapshot();
  data.features.push({
    id: "overlap-feature", datasetId: data.dataset.id, level: "LGA",
    sourceCode: "002", parentSourceCode: "01", geometry: polygon(3.75, 4.75, 4.75, 5.75),
  });
  data.lgaMappings.push({
    id: "overlap-map", datasetId: data.dataset.id, featureId: "overlap-feature",
    stateId: "state-canonical", lgaId: "another-lga",
    reviewStatus: "APPROVED",
    canonicalSnapshotKey: `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`,
  });
  const result = await serviceWith(data).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "MANUAL_COORDINATES",
  });
  assert.equal(result.code, "ADMIN_LOCATION_AMBIGUOUS");
});


test("fails closed when the boundary dataset has no verified attestation", async () => {
  const data = snapshot({ dataset: { verificationStatus: "PENDING", verifiedAt: null, verificationReportSha256: null } });
  const result = await serviceWith(data).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "MAP_PIN",
  });
  assert.equal(result.code, "ADMIN_BOUNDARY_UNAVAILABLE");
});

test("fails closed when a required administrative geometry is invalid", async () => {
  const data = snapshot();
  data.features[1].geometry = { type: "Point", coordinates: [4, 5] };
  const result = await serviceWith(data).resolveCoordinates({
    coordinates: { latitude: 5, longitude: 4 },
    inputSource: "MAP_PIN",
  });
  assert.equal(result.code, "ADMIN_GEOMETRY_INVALID");
});

test("returns not-found for coordinates outside the verified administrative snapshot", async () => {
  const result = await serviceWith(snapshot()).resolveCoordinates({
    coordinates: { latitude: 10, longitude: 10 },
    inputSource: "DEVICE_GPS",
  });
  assert.equal(result.code, "ADMIN_LOCATION_NOT_FOUND");
});

test("labels Osun provisional coordinate resolution and preserves its crosswalk provenance", async () => {
  const stable = value => {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
  };
  const hashGeometry = geometry => createHash("sha256").update(stable(geometry)).digest("hex");
  const canonicalState = {
    id: "osun-state", countryId: "country-ng", country: { code: "NG" },
    code: "NG-OS", name: "Osun", lgas: [],
  };
  for (let i = 1; i <= 30; i += 1) {
    canonicalState.lgas.push({
      id: `osun-lga-${i}`, stateId: canonicalState.id,
      code: `NG030${String(i).padStart(3, "0")}`, name: `Osun LGA ${i}`,
    });
  }
  const canonicalStates = [canonicalState];
  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  const dataset = {
    id: "grid3-osun-pending", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION, verificationStatus: "PENDING",
    verifiedAt: null, verificationReportSha256: null, verificationCanonicalSnapshotDigest: null,
  };
  const stateGeometry = polygon(0, 0, 10, 10);
  const stateFeature = {
    id: "osun-state-feature", datasetId: dataset.id, level: "STATE",
    sourceCode: "OS", geometry: stateGeometry, geometrySha256: hashGeometry(stateGeometry),
    validationStatus: "STRUCTURE_VALIDATED",
  };
  const features = [stateFeature];
  const lgaMappings = [];
  for (let i = 1; i <= 30; i += 1) {
    const col = (i - 1) % 6, row = Math.floor((i - 1) / 6);
    const geometry = polygon(col * 1.5 + 0.1, row * 1.5 + 0.1, col * 1.5 + 1.1, row * 1.5 + 1.1);
    const featureId = `osun-lga-feature-${i}`;
    features.push({
      id: featureId, datasetId: dataset.id, level: "LGA",
      sourceCode: `300${String(i).padStart(2, "0")}`, parentSourceCode: "OS",
      geometry, geometrySha256: hashGeometry(geometry), validationStatus: "STRUCTURE_VALIDATED",
    });
    lgaMappings.push({
      id: `osun-lga-map-${i}`, datasetId: dataset.id, featureId,
      stateId: canonicalState.id, lgaId: canonicalState.lgas[i - 1].id,
      reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1",
      canonicalSnapshotKey: `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`,
      evidence: { provisionalOperationalUse: true, crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256 },
    });
  }
  const snapshotValue = {
    dataset, features, canonicalStates, lgaMappings,
    stateMappings: [{
      id: "osun-state-map", datasetId: dataset.id, featureId: stateFeature.id,
      stateId: canonicalState.id, reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1",
      canonicalSnapshotKey: `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`,
      evidence: { provisionalOperationalUse: true, crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256 },
    }],
    operationalScopes: [{
      id: "osun-scope", datasetId: dataset.id, stateId: canonicalState.id, status: "ENABLED",
      crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
      canonicalSnapshotDigest, expectedLgaCount: 30,
    }],
  };
  const result = await serviceWith(snapshotValue).resolveCoordinates({
    coordinates: { latitude: 0.5, longitude: 0.5 },
    inputSource: "MAP_PIN",
  });
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.point.administrative.status, "PROVISIONAL");
  assert.equal(result.point.provenance.operationalMode, "PROVISIONAL_SCOPED");
  assert.equal(result.point.provenance.crosswalkSha256, NIGERIA_PROVISIONAL_CROSSWALK_SHA256);
  assert.deepEqual(result.point.provenance.provisionalScopeIds, ["osun-scope"]);
});
