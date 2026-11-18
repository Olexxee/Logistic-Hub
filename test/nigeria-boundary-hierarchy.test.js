import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNigeriaBoundaryHierarchyReport,
  NIGERIA_BOUNDARY_HIERARCHY_VALIDATOR_VERSION,
} from "../src/modules/geography/nigeria-boundary-hierarchy.js";

const polygon = (ring) => ({ type: "Polygon", coordinates: [ring] });
const square = (x1, y1, x2, y2) => polygon([[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]);
const dataset = {
  id: "dataset-1",
  sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
  sourceVersion: "snapshot-1",
  sourceName: "GRID3 Nigeria",
  sourceUrl: "https://grid3.gov.ng/",
  license: "CC BY 4.0",
  attribution: "GRID3 attribution",
  retrievedAt: new Date("2026-11-18T05:47:04.378Z"),
};
const state = (sourceCode, geometry, sourceFeatureId = sourceCode) => ({
  id: `state-${sourceCode}`, level: "STATE", sourceFeatureId, sourceName: sourceFeatureId,
  sourceCode, geometry,
});
const lga = (sourceFeatureId, parentSourceCode, geometry, parentSourceName = "display only") => ({
  id: `lga-${sourceFeatureId}`, level: "LGA", sourceFeatureId, sourceName: sourceFeatureId,
  sourceCode: `LGA-${sourceFeatureId}`, parentSourceCode, parentSourceName, geometry,
});
const report = (features, expected = { states: 1, lgas: 1 }) =>
  buildNigeriaBoundaryHierarchyReport({ dataset, features, expected });

test("verifies source-code-linked LGA fully contained by its declared parent", () => {
  const result = report([state("ST-A", square(0, 0, 10, 10)), lga("LGA-1", "ST-A", square(1, 1, 2, 2))]);
  assert.equal(result.outcome, "VERIFIED");
  assert.equal(result.validatorVersion, NIGERIA_BOUNDARY_HIERARCHY_VALIDATOR_VERSION);
  assert.deepEqual(result.counts, { states: 1, lgas: 1, total: 2, valid: 1, invalid: 0, unverified: 0, boundaryContactFeatures: 0 });
  assert.equal(result.scope.databaseMutationPerformed, false);
  assert.equal(result.scope.sourceGeometryModified, false);
  assert.equal(result.scope.canonicalRecordsModified, false);
  assert.equal(result.scope.serviceZonesModified, false);
});

test("does not use parent names to resolve source hierarchy", () => {
  const result = report([state("ST-A", square(0, 0, 10, 10)), lga("LGA-1", "UNKNOWN", square(1, 1, 2, 2), "ST-A")]);
  assert.equal(result.features[0].status, "UNVERIFIED");
  assert.equal(result.features[0].findings[0].code, "PARENT_STATE_CODE_UNMATCHED");
});

test("marks missing parent codes unverified", () => {
  const result = report([state("ST-A", square(0, 0, 10, 10)), lga("LGA-1", null, square(1, 1, 2, 2))]);
  assert.equal(result.features[0].status, "UNVERIFIED");
  assert.equal(result.features[0].findings[0].code, "PARENT_SOURCE_CODE_MISSING");
});

test("marks duplicate state source codes as ambiguous", () => {
  const result = report([
    state("ST-A", square(0, 0, 10, 10), "A1"),
    state("ST-A", square(0, 0, 10, 10), "A2"),
    lga("LGA-1", "ST-A", square(1, 1, 2, 2)),
  ], { states: 2, lgas: 1 });
  assert.equal(result.features[0].status, "UNVERIFIED");
  assert.ok(result.findings.some((finding) => finding.code === "DUPLICATE_STATE_SOURCE_CODE"));
});

test("rejects an LGA outside its declared parent", () => {
  const result = report([state("ST-A", square(0, 0, 10, 10)), lga("LGA-1", "ST-A", square(11, 1, 12, 2))]);
  assert.equal(result.features[0].status, "INVALID");
  assert.equal(result.features[0].findings[0].code, "LGA_OUTSIDE_PARENT_STATE");
});

test("rejects an LGA crossing its declared parent boundary", () => {
  const result = report([state("ST-A", square(0, 0, 10, 10)), lga("LGA-1", "ST-A", square(9, 1, 11, 2))]);
  assert.equal(result.features[0].status, "INVALID");
  assert.ok(["LGA_OUTSIDE_PARENT_STATE", "LGA_CROSSES_PARENT_STATE_BOUNDARY"].includes(result.features[0].findings[0].code));
});

test("allows LGA and parent to share a boundary segment", () => {
  const result = report([
    state("ST-A", square(0, 0, 10, 10)),
    state("ST-B", square(10, 0, 20, 10)),
    lga("LGA-1", "ST-A", square(9, 1, 10, 2)),
  ], { states: 2, lgas: 1 });
  assert.equal(result.features[0].status, "VALID");
  assert.ok(result.notices.some((notice) => notice.code === "PARENT_BOUNDARY_CONTACT"));
});

test("rejects an LGA spatially overlapping a second state polygon", () => {
  const result = report([
    state("ST-A", square(0, 0, 10, 10)),
    state("ST-B", square(4, 4, 12, 12)),
    lga("LGA-1", "ST-A", square(5, 5, 6, 6)),
  ], { states: 2, lgas: 1 });
  assert.equal(result.features[0].status, "INVALID");
  assert.equal(result.features[0].findings[0].code, "LGA_SPANS_MULTIPLE_STATE_POLYGONS");
});

test("fails closed when dataset is missing", () => {
  const result = buildNigeriaBoundaryHierarchyReport({ dataset: null, features: [] });
  assert.equal(result.outcome, "FAILED");
  assert.equal(result.findings[0].code, "DATASET_NOT_FOUND");
});
