import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import {
  prepareNigeriaAdministrativeBoundaries,
  prepareNigeriaProvisionalAdministrativeBoundaries,
  resolveNigeriaAdministrativePoint,
} from "../src/modules/geography/nigeria-administrative-coordinate-resolution.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[
    [west, south], [east, south], [east, north],
    [west, north], [west, south],
  ]],
});

function fixture(overrides = {}) {
  const { dataset: datasetOverrides, ...otherOverrides } = overrides;
  const canonicalStates = [{
    id: "canonical-state-1", countryId: "country-ng", country: { code: "NG" },
    code: "NG-XX", name: "Example State",
    lgas: [{ id: "canonical-lga-1", stateId: "canonical-state-1", code: "NG001001", name: "Example LGA" }],
  }];
  const dataset = {
    id: "dataset-1",
    sourceVersion: "grid3-v1",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "a".repeat(64),
    verificationCanonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates }),
    verifiedAt: new Date("2026-11-21T00:00:00.000Z"),
    ...datasetOverrides,
  };
  const features = [
    {
      id: "state-feature-1", datasetId: dataset.id, level: "STATE",
      sourceCode: "01", geometry: polygon(3, 4, 5, 6),
    },
    {
      id: "lga-feature-1", datasetId: dataset.id, level: "LGA",
      sourceCode: "001", parentSourceCode: "01", geometry: polygon(3.5, 4.5, 4.5, 5.5),
    },
  ];
  const stateMappings = [{
    id: "state-map-1", datasetId: dataset.id, featureId: "state-feature-1",
    stateId: "canonical-state-1", reviewStatus: "APPROVED",
    canonicalSnapshotKey: "canonical-v1",
  }];
  const lgaMappings = [{
    id: "lga-map-1", datasetId: dataset.id, featureId: "lga-feature-1",
    stateId: "canonical-state-1", lgaId: "canonical-lga-1",
    reviewStatus: "APPROVED", canonicalSnapshotKey: "canonical-v1",
  }];
  return {
    dataset, features, stateMappings, lgaMappings,
    canonicalStates,
    expectedCanonicalSnapshotKey: "canonical-v1",
    ...otherOverrides,
  };
}

test("refuses datasets without a durable verification attestation", () => {
  const input = fixture({ dataset: { verificationStatus: "PENDING", verifiedAt: null, verificationReportSha256: null } });
  assert.equal(prepareNigeriaAdministrativeBoundaries(input).reason, "DATASET_VERIFICATION_REQUIRED");
});

test("resolves coordinates to canonical State and LGA identities", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture());
  assert.equal(prepared.status, "ready");
  const result = resolveNigeriaAdministrativePoint(prepared, { longitude: 4, latitude: 5 });
  assert.equal(result.status, "resolved");
  assert.equal(result.stateId, "canonical-state-1");
  assert.equal(result.lgaId, "canonical-lga-1");
});

test("refuses a dataset when canonical geography changed after attestation", () => {
  const input = fixture();
  input.canonicalStates[0].name = "Renamed State";
  assert.equal(prepareNigeriaAdministrativeBoundaries(input).reason, "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE");
});

test("refuses legacy verified datasets without a canonical snapshot digest", () => {
  const input = fixture({ dataset: { verificationCanonicalSnapshotDigest: null } });
  assert.equal(prepareNigeriaAdministrativeBoundaries(input).reason, "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE");
});

test("refuses pending or stale identity mappings", () => {
  const input = fixture();
  input.lgaMappings[0].reviewStatus = "PENDING";
  assert.equal(prepareNigeriaAdministrativeBoundaries(input).reason, "APPROVED_IDENTITY_MAPPINGS_REQUIRED");
});

test("refuses an LGA whose mapped State contradicts its GRID3 parent mapping", () => {
  const input = fixture();
  input.lgaMappings[0].stateId = "different-state";
  assert.equal(prepareNigeriaAdministrativeBoundaries(input).reason, "LGA_PARENT_STATE_MISMATCH");
});

test("does not resolve coordinates outside the administrative boundaries", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture());
  assert.equal(resolveNigeriaAdministrativePoint(prepared, { longitude: 10, latitude: 10 }).reason, "ADMINISTRATIVE_BOUNDARY_NOT_FOUND");
});

test("rejects invalid WGS84 coordinates", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture());
  assert.equal(resolveNigeriaAdministrativePoint(prepared, { longitude: 181, latitude: 5 }).reason, "WGS84_COORDINATE_INVALID");
});

test("fails closed when multiple LGA boundaries contain the coordinate", () => {
  const input = fixture();
  input.features.push({
    id: "lga-feature-2", datasetId: input.dataset.id, level: "LGA",
    sourceCode: "002", parentSourceCode: "01", geometry: polygon(3.75, 4.75, 4.75, 5.75),
  });
  input.lgaMappings.push({
    id: "lga-map-2", datasetId: input.dataset.id, featureId: "lga-feature-2",
    stateId: "canonical-state-1", lgaId: "canonical-lga-2",
    reviewStatus: "APPROVED", canonicalSnapshotKey: "canonical-v1",
  });
  const prepared = prepareNigeriaAdministrativeBoundaries(input);
  assert.equal(prepared.status, "ready");
  assert.equal(resolveNigeriaAdministrativePoint(prepared, { longitude: 4, latitude: 5 }).reason, "ADMINISTRATIVE_BOUNDARY_OVERLAP");
});


const provisionalCrosswalkSha256 = "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e";
const provisionalScopeVersion = "OSUN_IFE_CENTRAL_OSOGBO_V1";
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const geometryHash = geometry => createHash("sha256").update(stable(geometry)).digest("hex");

function provisionalFixture() {
  const canonicalStates = [{
    id: "osun-state", countryId: "country-ng", country: { code: "NG" },
    code: "NG-OS", name: "Osun",
    lgas: [
      { id: "ife-central", stateId: "osun-state", code: "NG030011", name: "Ife Central" },
      { id: "osogbo", stateId: "osun-state", code: "NG030030", name: "Osogbo" },
    ],
  }];
  const stateGeometry = polygon(3, 4, 5, 6);
  const ifeGeometry = polygon(3.2, 4.5, 4.0, 5.5);
  const osogboGeometry = polygon(4.1, 4.5, 4.9, 5.5);
  const hashes = { states: "a".repeat(64), lgas: "b".repeat(64) };
  const sourceVersion = `${hashes.states}-${hashes.lgas}`;
  const dataset = {
    id: "provisional-dataset", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion, verificationStatus: "PENDING", verifiedAt: null, verificationReportSha256: null,
    manifest: {
      files: { states: { sha256: hashes.states }, lgas: { sha256: hashes.lgas } },
      provisionalOperational: {
        scopeVersion: provisionalScopeVersion,
        crosswalkSha256: provisionalCrosswalkSha256,
        sourceVersion,
        canonicalSnapshotKey: "canonical-v1",
        canonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates }),
        stateCode: "NG-OS",
        lgaCodes: ["NG030011", "NG030030"],
      },
    },
  };
  const features = [
    { id: "osun-source", datasetId: dataset.id, level: "STATE", sourceFeatureId: "1156", sourceName: "Osun", sourceCode: "OS", geometry: stateGeometry, geometrySha256: geometryHash(stateGeometry), validationStatus: "STRUCTURE_VALIDATED" },
    { id: "ife-source", datasetId: dataset.id, level: "LGA", sourceFeatureId: "28583", sourceName: "Ife Central", sourceCode: "30011", parentSourceCode: "OS", geometry: ifeGeometry, geometrySha256: geometryHash(ifeGeometry), validationStatus: "STRUCTURE_VALIDATED" },
    { id: "osogbo-source", datasetId: dataset.id, level: "LGA", sourceFeatureId: "28654", sourceName: "Osogbo", sourceCode: "30030", parentSourceCode: "OS", geometry: osogboGeometry, geometrySha256: geometryHash(osogboGeometry), validationStatus: "STRUCTURE_VALIDATED" },
  ];
  const evidence = extra => ({
    provisionalOperational: true,
    provisionalCrosswalkSha256,
    provisionalScopeVersion,
    ...extra,
  });
  const stateMappings = [{
    id: "osun-map", datasetId: dataset.id, featureId: "osun-source", stateId: "osun-state",
    reviewStatus: "PENDING", canonicalSnapshotKey: "canonical-v1",
    mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence: evidence({ candidateBasis: "LEGACY_NORMALIZED_STATE_NAME_MATCH" }),
  }];
  const lgaMappings = [
    { id: "ife-map", datasetId: dataset.id, featureId: "ife-source", stateId: "osun-state", lgaId: "ife-central", reviewStatus: "PENDING", canonicalSnapshotKey: "canonical-v1", mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence: evidence({ spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME", reciprocalDifferentNameLead: false }) },
    { id: "osogbo-map", datasetId: dataset.id, featureId: "osogbo-source", stateId: "osun-state", lgaId: "osogbo", reviewStatus: "PENDING", canonicalSnapshotKey: "canonical-v1", mappingMethod: "PROVISIONAL_CROSSWALK_V1", evidence: evidence({ spatialReviewPriority: "P2_MODERATE_IOU_EXACT_NAME", reciprocalDifferentNameLead: false }) },
  ];
  return { dataset, features, stateMappings, lgaMappings, canonicalStates, expectedCanonicalSnapshotKey: "canonical-v1" };
}

test("prepares only the authorized provisional Osun launch scope", () => {
  const prepared = prepareNigeriaProvisionalAdministrativeBoundaries(provisionalFixture());
  assert.equal(prepared.status, "ready");
  assert.equal(prepared.trustLevel, "PROVISIONAL");
  assert.deepEqual(prepared.provisionalScope.lgaCodes, ["NG030011", "NG030030"]);
  assert.equal(prepared.lgas.length, 2);
  const result = resolveNigeriaAdministrativePoint(prepared, { longitude: 3.6, latitude: 5 });
  assert.equal(result.status, "resolved");
  assert.equal(result.lgaId, "ife-central");
});

test("does not resolve provisional coordinates outside the two authorized LGAs", () => {
  const prepared = prepareNigeriaProvisionalAdministrativeBoundaries(provisionalFixture());
  assert.equal(resolveNigeriaAdministrativePoint(prepared, { longitude: 4.05, latitude: 5 }).reason, "ADMINISTRATIVE_BOUNDARY_NOT_FOUND");
});

test("rejects provisional scope expansion or a changed crosswalk digest", () => {
  const input = provisionalFixture();
  input.dataset.manifest.provisionalOperational.lgaCodes.push("NG030001");
  assert.equal(prepareNigeriaProvisionalAdministrativeBoundaries(input).reason, "PROVISIONAL_OPERATIONAL_SCOPE_INVALID");
  const changed = provisionalFixture();
  changed.dataset.manifest.provisionalOperational.crosswalkSha256 = "f".repeat(64);
  assert.equal(prepareNigeriaProvisionalAdministrativeBoundaries(changed).reason, "PROVISIONAL_OPERATIONAL_SCOPE_INVALID");
});

test("rejects provisional LGA candidates with unresolved spatial conflict flags", () => {
  const input = provisionalFixture();
  input.lgaMappings[0].evidence.spatialReviewPriority = "P0_RECIPROCAL_DIFFERENT_NAME_LEAD";
  input.lgaMappings[0].evidence.reciprocalDifferentNameLead = true;
  assert.equal(prepareNigeriaProvisionalAdministrativeBoundaries(input).reason, "PROVISIONAL_LGA_MAPPING_NOT_ELIGIBLE:NG030011");
});

test("rejects provisional mappings when canonical geography changes", () => {
  const input = provisionalFixture();
  input.canonicalStates[0].lgas[0].name = "Renamed LGA";
  assert.equal(prepareNigeriaProvisionalAdministrativeBoundaries(input).reason, "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE");
});

test("rejects source geometry that no longer matches its pinned feature hash", () => {
  const input = provisionalFixture();
  input.features[1].geometry = polygon(3.25, 4.5, 4.0, 5.5);
  assert.equal(prepareNigeriaProvisionalAdministrativeBoundaries(input).reason, "PROVISIONAL_LGA_FEATURE_INVALID:NG030011");
});
