import test from "node:test";
import assert from "node:assert/strict";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import {
  prepareNigeriaAdministrativeBoundaries,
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
