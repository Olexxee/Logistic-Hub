import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createGeographicIntelligenceService } from "../src/modules/geography/geographic-intelligence.service.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";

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


test("resolves only Osun launch LGAs with explicit provisional provenance", async () => {
  const stateGeometry = polygon(3, 4, 5, 6);
  const ifeGeometry = polygon(3.2, 4.5, 4.0, 5.5);
  const osogboGeometry = polygon(4.1, 4.5, 4.9, 5.5);
  const stable = value => {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
  };
  const geometrySha256 = geometry => createHash("sha256").update(stable(geometry)).digest("hex");
  const crosswalkSha256 = "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e";
  const scopeVersion = "OSUN_IFE_CENTRAL_OSOGBO_V1";
  const canonicalStates = [{
    id: "osun-state", countryId: "country-ng", country: { code: "NG" }, code: "NG-OS", name: "Osun",
    lgas: [
      { id: "ife-central", stateId: "osun-state", code: "NG030011", name: "Ife Central" },
      { id: "osogbo", stateId: "osun-state", code: "NG030030", name: "Osogbo" },
    ],
  }];
  const hashes = { states: "a".repeat(64), lgas: "b".repeat(64) };
  const sourceVersion = `${hashes.states}-${hashes.lgas}`;
  const canonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const dataset = {
    id: "dataset-provisional", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion, verificationStatus: "PENDING", verifiedAt: null, verificationReportSha256: null,
    manifest: {
      files: { states: { sha256: hashes.states }, lgas: { sha256: hashes.lgas } },
      provisionalOperational: {
        scopeVersion, crosswalkSha256, sourceVersion, canonicalSnapshotKey,
        canonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates }),
        stateCode: "NG-OS", lgaCodes: ["NG030011", "NG030030"],
      },
    },
  };
  const features = [
    { id: "osun-source", datasetId: dataset.id, level: "STATE", sourceFeatureId: "1156", sourceName: "Osun", sourceCode: "OS", geometry: stateGeometry, geometrySha256: geometrySha256(stateGeometry), validationStatus: "STRUCTURE_VALIDATED" },
    { id: "ife-source", datasetId: dataset.id, level: "LGA", sourceFeatureId: "28583", sourceName: "Ife Central", sourceCode: "30011", parentSourceCode: "OS", geometry: ifeGeometry, geometrySha256: geometrySha256(ifeGeometry), validationStatus: "STRUCTURE_VALIDATED" },
    { id: "osogbo-source", datasetId: dataset.id, level: "LGA", sourceFeatureId: "28654", sourceName: "Osogbo", sourceCode: "30030", parentSourceCode: "OS", geometry: osogboGeometry, geometrySha256: geometrySha256(osogboGeometry), validationStatus: "STRUCTURE_VALIDATED" },
  ];
  const evidence = extra => ({ provisionalOperational: true, provisionalCrosswalkSha256: crosswalkSha256, provisionalScopeVersion: scopeVersion, ...extra });
  const snapshot = {
    dataset, features, canonicalStates,
    stateMappings: [{
      id: "osun-map", datasetId: dataset.id, featureId: "osun-source", stateId: "osun-state",
      reviewStatus: "PENDING", canonicalSnapshotKey, mappingMethod: "PROVISIONAL_CROSSWALK_V1",
      evidence: evidence({ candidateBasis: "LEGACY_NORMALIZED_STATE_NAME_MATCH" }),
    }],
    lgaMappings: [
      { id: "ife-map", datasetId: dataset.id, featureId: "ife-source", stateId: "osun-state", lgaId: "ife-central", reviewStatus: "PENDING", canonicalSnapshotKey, mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence: evidence({ spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME", reciprocalDifferentNameLead: false }) },
      { id: "osogbo-map", datasetId: dataset.id, featureId: "osogbo-source", stateId: "osun-state", lgaId: "osogbo", reviewStatus: "PENDING", canonicalSnapshotKey, mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence: evidence({ spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME", reciprocalDifferentNameLead: false }) },
    ],
  };
  const service = createGeographicIntelligenceService({
    repository: {
      findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => null,
      findProvisionalNigeriaAdministrativeBoundarySnapshot: async () => snapshot,
    },
    clock: () => new Date("2026-11-30T12:00:00.000Z"),
    idFactory: () => "provisional-resolution-id",
  });
  const result = await service.resolveCoordinates({
    coordinates: { latitude: 5, longitude: 3.6 },
    inputSource: "MAP_PIN",
  });
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.point.administrative.status, "PROVISIONAL");
  assert.equal(result.point.administrative.lgaId, "ife-central");
  assert.equal(result.point.provenance.trustLevel, "PROVISIONAL");
  assert.equal(result.point.provenance.provisionalCrosswalkSha256, crosswalkSha256);
  assert.equal(result.point.provenance.resolutionMethod, "SCOPED_PROVISIONAL_ADMINISTRATIVE_POLYGON_CONTAINMENT");
});
